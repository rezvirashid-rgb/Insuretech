import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, UnauthorizedException, UnprocessableEntityException } from '@nestjs/common';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { env } from '../../platform/env';
import type { AuthContext } from '../../platform/http/auth-context';
import { OutboxService, type DomainEvent } from '../../platform/outbox/outbox.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { CatalogService } from '../products/catalog.service';
import { MotorLifeService } from '../claims/motor-life.service';
import { ClaimsService } from '../claims/claims.service';
import { PurchaseService, type NomineeIn } from '../purchase/purchase.service';

const MAX_ATTEMPTS = 5;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const json = (v: unknown) => v as Prisma.InputJsonValue;
export const signWebhook = (secret: string, ts: number, body: string) => `t=${ts},v1=${createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex')}`;

export interface PartnerCustomer { fullName: string; mobile: string; nid: string; dob: string }

/** Embedded-insurance API for partners (e.g. a mobile wallet): quote, bind, pay, claim, and signed webhooks. */
@Injectable()
export class PartnerService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Partner');
  private timer?: NodeJS.Timeout;
  constructor(private readonly prisma: PrismaService, private readonly outbox: OutboxService, private readonly catalog: CatalogService, private readonly purchase: PurchaseService, private readonly motor: MotorLifeService, private readonly claims: ClaimsService) {}

  onModuleInit() {
    this.outbox.bus.on('PolicyIssued', (e: DomainEvent) => void this.fanout(e, 'policy.issued', 'policy', (e.payload as { policyId: string }).policyId).catch((x) => this.log.error(x)));
    for (const t of ['ClaimIntimated', 'ClaimApproved', 'ClaimRejected', 'DisbursementSettled']) {
      this.outbox.bus.on(t, (e: DomainEvent) => void this.fanout(e, 'claim.updated', 'claim', (e.payload as { claimId: string }).claimId).catch((x) => this.log.error(x)));
    }
    if (process.env.OUTBOX_POLL !== 'off') this.timer = setInterval(() => void this.deliver().catch((x) => this.log.error(x)), 2000);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  // ---- clients and keys ----
  async createClient(name: string, webhookUrl?: string) {
    if (webhookUrl) this.checkUrl(webhookUrl);
    const prefix = randomBytes(4).toString('hex'), secret = randomBytes(16).toString('hex');
    const apiKey = `rk_test_${prefix}_${secret}`;
    const webhookSecret = `whsec_${randomBytes(16).toString('hex')}`;
    const c = await this.prisma.withSystem('api client create', (tx) => tx.apiClient.create({ data: { name, keyPrefix: prefix, keyHash: sha(apiKey), webhookUrl, webhookSecret } }));
    return { id: c.id, name, apiKey, webhookSecret, note: 'The key and secret are shown once. Store them safely.' };
  }
  async listClients() {
    return this.prisma.withSystem('api client list', async (tx) => (await tx.apiClient.findMany({ orderBy: { createdAt: 'asc' } })).map((c) => ({ id: c.id, name: c.name, keyPrefix: c.keyPrefix, webhookUrl: c.webhookUrl, status: c.status })));
  }
  private checkUrl(u: string) {
    let url: URL; try { url = new URL(u); } catch { throw new BadRequestException('Invalid webhook URL'); }
    if (!['http:', 'https:'].includes(url.protocol)) throw new BadRequestException('Webhook URL must be http(s)');
    if (!env().DEMO_MODE && (url.protocol !== 'https:' || /^(localhost|127\.|10\.|192\.168\.|169\.254\.)/.test(url.hostname))) throw new BadRequestException('Webhook URL must be a public https URL');
  }

  /** Verifies `x-api-key`. Constant-time hash comparison; the key itself is never stored. */
  async authenticate(key: string | undefined) {
    const m = /^rk_test_([0-9a-f]{8})_[0-9a-f]{32}$/.exec(key ?? '');
    if (!m) throw new UnauthorizedException('Missing or malformed API key');
    const c = await this.prisma.withSystem('api key lookup', (tx) => tx.apiClient.findUnique({ where: { keyPrefix: m[1] } }));
    const a = Buffer.from(sha(key!)), b = Buffer.from(c?.keyHash ?? '0'.repeat(64));
    if (!c || c.status !== 'ACTIVE' || a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException('Invalid API key');
    return c;
  }

  // ---- customers ----
  private async customer(c: PartnerCustomer): Promise<AuthContext> {
    return this.prisma.withSystem('partner customer', async (tx) => {
      let party = await tx.party.findFirst({ where: { mobile: c.mobile } });
      if (!party) {
        const user = await tx.user.upsert({ where: { mobile: c.mobile }, update: {}, create: { mobile: c.mobile, name: c.fullName } });
        const org = await tx.organization.create({ data: { type: 'CUSTOMER', name: `Customer ${c.fullName}` } });
        await tx.membership.create({ data: { userId: user.id, organizationId: org.id, tenantId: null, roles: ['CUSTOMER'], scope: {}, isDefault: true } });
        party = await tx.party.create({ data: { ucid: `RKK-${randomBytes(3).toString('hex').toUpperCase()}-${randomBytes(3).toString('hex').toUpperCase()}`, fullName: c.fullName, mobile: c.mobile, userId: user.id } });
      }
      const m = await tx.membership.findFirst({ where: { userId: party.userId!, status: 'ACTIVE' }, include: { organization: true } });
      if (!m) throw new UnprocessableEntityException('Customer has no active membership');
      return { userId: party.userId!, membershipId: m.id, orgId: m.organizationId, orgType: m.organization.type, tenantId: null, roles: ['CUSTOMER'], scope: {} } as AuthContext;
    });
  }

  // ---- full loop ----
  quote(line: string, input: Record<string, unknown>) { return this.catalog.quote(line, input); }

  async bind(clientId: string, cid: string, b: { quoteId: string; customer: PartnerCustomer; insured: Record<string, unknown>; nominees: NomineeIn[]; consentAccepted: boolean; provider?: string }) {
    const ctx = await this.customer(b.customer);
    const pol = await this.purchase.propose(ctx, cid, { quoteId: b.quoteId, nid: b.customer.nid, dob: b.customer.dob, insured: b.insured, nominees: b.nominees, consentAccepted: b.consentAccepted });
    await this.prisma.withSystem('partner tag', (tx) => tx.policy.update({ where: { id: pol.id }, data: { partnerClientId: clientId, channel: 'PARTNER' } }));
    if (pol.status !== 'PAYMENT_PENDING') return { policyId: pol.id, status: pol.status, payment: null };
    const intent = await this.purchase.createPayment(ctx, cid, pol.id, b.provider ?? 'BKASH');
    return { policyId: pol.id, status: pol.status, premiumPaisa: pol.premiumPaisa, payment: intent };
  }

  async policy(clientId: string, id: string) {
    return this.prisma.withSystem('partner policy', async (tx) => {
      const p = await tx.policy.findFirst({ where: { id, partnerClientId: clientId } });
      if (!p) throw new NotFoundException('Policy not found');
      return { id: p.id, number: p.number, status: p.status, line: p.line, premiumPaisa: Number(p.premiumPaisa), startsAt: p.startsAt, endsAt: p.endsAt, regulatorId: p.regulatorId, ecardToken: p.ecardToken };
    });
  }

  async fileClaim(clientId: string, cid: string, b: { policyId: string; customerMobile: string; lossDate: string; description: string; photos: { name: string; sha256: string; phash?: string }[]; garageOrgId?: string }) {
    const owner = await this.prisma.withSystem('partner claim owner', async (tx) => {
      const p = await tx.policy.findFirst({ where: { id: b.policyId, partnerClientId: clientId } });
      if (!p?.partyId) throw new NotFoundException('Policy not found');
      const party = await tx.party.findUniqueOrThrow({ where: { id: p.partyId } });
      if (party.mobile !== b.customerMobile) throw new ConflictException('Customer does not match the policy');
      return party;
    });
    const ctx = await this.customer({ fullName: owner.fullName, mobile: owner.mobile!, nid: '', dob: '' });
    const c = await this.motor.fnol(ctx, cid, { policyId: b.policyId, lossDate: b.lossDate, description: b.description, photos: b.photos, garageOrgId: b.garageOrgId }) as { id: string };
    await this.prisma.withSystem('partner claim tag', async (tx) => { const row = await tx.claim.findUniqueOrThrow({ where: { id: c.id } }); await tx.claim.update({ where: { id: c.id }, data: { details: json({ ...(row.details as object), partnerClientId: clientId }) } }); });
    return this.claim(clientId, c.id);
  }
  async claim(clientId: string, id: string) {
    return this.prisma.withSystem('partner claim', async (tx) => {
      const c = await tx.claim.findUnique({ where: { id } });
      if (!c || (c.details as { partnerClientId?: string })?.partnerClientId !== clientId) throw new NotFoundException('Claim not found');
      return { id: c.id, claimNo: c.claimNo, kind: c.kind, status: c.status, claimedPaisa: Number(c.claimedPaisa), approvedPaisa: Number(c.approvedPaisa) };
    });
  }

  // ---- webhooks ----
  private async fanout(e: DomainEvent, event: string, kind: 'policy' | 'claim', id: string) {
    await this.prisma.withSystem('webhook fanout', async (tx) => {
      let clientId: string | undefined, data: unknown;
      if (kind === 'policy') { const p = await tx.policy.findUnique({ where: { id } }); clientId = p?.partnerClientId ?? undefined; data = p && { policyId: p.id, number: p.number, status: p.status, regulatorId: p.regulatorId }; }
      else { const c = await tx.claim.findUnique({ where: { id } }); clientId = (c?.details as { partnerClientId?: string } | undefined)?.partnerClientId; data = c && { claimId: c.id, claimNo: c.claimNo, status: c.status, approvedPaisa: Number(c.approvedPaisa) }; }
      if (!clientId) return;
      const client = await tx.apiClient.findUnique({ where: { id: clientId } });
      if (!client?.webhookUrl) return;
      await tx.webhookDelivery.create({ data: { clientId, event, payload: json({ id: e.id, type: event, createdAt: new Date().toISOString(), data }) } });
    });
  }

  /** Delivers due webhooks with an HMAC signature; failed ones retry with backoff, then stop. */
  async deliver() {
    const due = await this.prisma.withSystem('webhook due', (tx) => tx.webhookDelivery.findMany({ where: { status: 'PENDING', nextAttemptAt: { lte: new Date() } }, orderBy: { createdAt: 'asc' }, take: 50 }));
    const out = { delivered: 0, failed: 0 };
    for (const d of due) {
      const client = await this.prisma.withSystem('webhook client', (tx) => tx.apiClient.findUnique({ where: { id: d.clientId } }));
      let status = 0, ok = false;
      try {
        const body = JSON.stringify(d.payload); const ts = Math.floor(Date.now() / 1000);
        const res = await fetch(client!.webhookUrl!, { method: 'POST', signal: AbortSignal.timeout(5000), headers: { 'content-type': 'application/json', 'x-rokkhok-event': d.event, 'x-rokkhok-delivery': d.id, 'x-rokkhok-signature': signWebhook(client!.webhookSecret, ts, body) }, body });
        status = res.status; ok = res.ok;
      } catch { status = 0; }
      const attempts = d.attempts + 1;
      await this.prisma.withSystem('webhook result', (tx) => tx.webhookDelivery.update({ where: { id: d.id }, data: ok ? { status: 'DELIVERED', attempts, lastStatus: status, deliveredAt: new Date() } : { attempts, lastStatus: status, status: attempts >= MAX_ATTEMPTS ? 'FAILED' : 'PENDING', nextAttemptAt: new Date(Date.now() + Math.min(2000 * 2 ** attempts, 300000)) } }));
      ok ? out.delivered++ : out.failed++;
    }
    return out;
  }
  async deliveries(clientId: string) {
    return this.prisma.withSystem('webhook list', (tx) => tx.webhookDelivery.findMany({ where: { clientId }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, event: true, status: true, attempts: true, lastStatus: true, createdAt: true, deliveredAt: true } }));
  }
  /** Makes retrying deliveries due now (used by the Demo Director and tests). */
  async retryNow() { await this.prisma.withSystem('webhook retry', (tx) => tx.webhookDelivery.updateMany({ where: { status: 'PENDING' }, data: { nextAttemptAt: new Date() } })); return this.deliver(); }
}
