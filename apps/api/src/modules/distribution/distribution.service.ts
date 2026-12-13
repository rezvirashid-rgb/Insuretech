import { ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { PurchaseService, type NomineeIn } from '../purchase/purchase.service';
import { ruleFor } from './commission';

export interface SaleIn { customerMobile: string; quoteId: string; nid: string; dob: string; insured: Record<string, unknown>; nominees: NomineeIn[]; consentAccepted: boolean; customerConfirmed: boolean }
const num = (v: bigint | number | null | undefined) => Number(v ?? 0);

/** Licensed sellers (life agents, bank corporate agents, brokers): assisted sales, statements, and the insurer's view of its distribution. */
@Injectable()
export class DistributionService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly clock: ClockService, private readonly purchase: PurchaseService) {}

  /** The seller's authorisations, one per insurer, with the commission rules that apply to each. */
  async profile(a: AuthContext) {
    return this.prisma.withSystem('intermediary profile', async (tx) => {
      const rows = await tx.intermediary.findMany({ where: { userId: a.userId }, orderBy: { createdAt: 'asc' } });
      const tenants = await tx.tenant.findMany({ where: { id: { in: rows.map((r) => r.tenantId) } }, select: { id: true, name: true, code: true } });
      const out = [];
      for (const r of rows) {
        const rules = await tx.commissionRule.findMany({ where: { tenantId: r.tenantId, intermediaryType: r.type }, orderBy: { line: 'asc' } });
        out.push({ id: r.id, type: r.type, licenceNo: r.licenceNo, licenceExpiry: r.licenceExpiry, status: r.status, insurer: tenants.find((t) => t.id === r.tenantId), rules: rules.map((x) => ({ line: x.line, allowed: x.allowed, firstYearBps: x.firstYearBps, renewalBps: x.renewalBps, reason: x.reason })) });
      }
      return out;
    });
  }

  /** Assisted-digital sale: the seller runs the journey for a registered customer, who confirms and pays on their own phone. */
  async assistedSale(a: AuthContext, cid: string, b: SaleIn) {
    if (!b.customerConfirmed) throw new UnprocessableEntityException('The customer must confirm the sale (OTP in production)');
    const now = await this.clock.now();
    const pre = await this.prisma.withSystem('assisted sale check', async (tx) => {
      const q = await tx.quote.findUnique({ where: { id: b.quoteId } });
      if (!q) throw new NotFoundException('Quote not found');
      const inter = await tx.intermediary.findUnique({ where: { tenantId_userId: { tenantId: q.tenantId, userId: a.userId } } });
      if (!inter || inter.status !== 'ACTIVE') throw new ForbiddenException('You are not an authorised seller for this insurer');
      if (inter.licenceExpiry < now) throw new ForbiddenException('Your licence has expired');
      const rule = await ruleFor(tx, q.tenantId, q.line, inter.type);
      if (!rule || !rule.allowed) {
        await this.audit.record(tx, { tenantId: q.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'distribution.sale_blocked', entityType: 'intermediary', entityId: inter.id, reason: rule?.reason ?? 'No commission rule', after: { line: q.line, type: inter.type }, correlationId: cid });
        return { blocked: rule?.reason ?? 'This seller type may not sell this line' } as const;
      }
      const party = await tx.party.findFirst({ where: { mobile: b.customerMobile } });
      if (!party?.userId) throw new NotFoundException('No registered customer with that mobile number: ask them to sign up first');
      return { inter, party } as const;
    });
    if ('blocked' in pre) throw new UnprocessableEntityException({ message: 'Sale not permitted', reason: pre.blocked });
    const customer: AuthContext = { ...a, userId: pre.party.userId!, roles: ['CUSTOMER'] };
    const pol = await this.purchase.propose(customer, cid, { quoteId: b.quoteId, nid: b.nid, dob: b.dob, insured: b.insured, nominees: b.nominees, consentAccepted: b.consentAccepted });
    await this.prisma.withSystem('assisted sale tag', async (tx) => {
      await tx.policy.update({ where: { id: pol.id }, data: { intermediaryId: pre.inter.id, channel: pre.inter.type } });
      await this.audit.record(tx, { tenantId: pol.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'distribution.assisted_sale', entityType: 'policy', entityId: pol.id, after: { intermediaryId: pre.inter.id, channel: pre.inter.type, customerConfirmed: true }, correlationId: cid });
    });
    return { ...pol, channel: pre.inter.type, intermediaryId: pre.inter.id };
  }

  /** Starts payment for a sale the seller made; the customer completes it on their phone. */
  async startPayment(a: AuthContext, cid: string, policyId: string, provider: string) {
    const p = await this.prisma.withSystem('assisted pay lookup', async (tx) => {
      const own = await tx.intermediary.findMany({ where: { userId: a.userId }, select: { id: true } });
      const pol = await tx.policy.findFirst({ where: { id: policyId, intermediaryId: { in: own.map((o) => o.id) } } });
      if (!pol?.partyId) throw new NotFoundException('Sale not found');
      const party = await tx.party.findUniqueOrThrow({ where: { id: pol.partyId } });
      return party;
    });
    return this.purchase.createPayment({ ...a, userId: p.userId!, roles: ['CUSTOMER'] }, cid, policyId, provider);
  }

  async sales(a: AuthContext) {
    return this.prisma.withSystem('my sales', async (tx) => {
      const own = await tx.intermediary.findMany({ where: { userId: a.userId }, select: { id: true } });
      const rows = await tx.policy.findMany({ where: { intermediaryId: { in: own.map((o) => o.id) } }, orderBy: { createdAt: 'desc' }, take: 100 });
      return rows.map((p) => ({ id: p.id, number: p.number, status: p.status, line: p.line, premiumPaisa: num(p.premiumPaisa), channel: p.channel, createdAt: p.createdAt }));
    });
  }

  async statement(a: AuthContext) {
    return this.prisma.withSystem('commission statement', async (tx) => {
      const own = await tx.intermediary.findMany({ where: { userId: a.userId }, select: { id: true } });
      const rows = await tx.commissionAccrual.findMany({ where: { intermediaryId: { in: own.map((o) => o.id) } }, orderBy: { createdAt: 'desc' } });
      const pols = await tx.policy.findMany({ where: { id: { in: rows.map((r) => r.policyId) } }, select: { id: true, number: true, line: true } });
      const lines = rows.map((r) => ({ id: r.id, kind: r.kind, policyNumber: pols.find((p) => p.id === r.policyId)?.number ?? null, line: pols.find((p) => p.id === r.policyId)?.line, basePaisa: num(r.basePaisa), rateBps: r.rateBps, amountPaisa: num(r.amountPaisa), note: r.note, createdAt: r.createdAt }));
      const byMonth: Record<string, number> = {};
      for (const l of lines) { const m = l.createdAt.toISOString().slice(0, 7); byMonth[m] = (byMonth[m] ?? 0) + l.amountPaisa; }
      return { lines, totalPaisa: lines.reduce((s, l) => s + l.amountPaisa, 0), byMonth };
    });
  }

  // ---- insurer side ----
  async tenantIntermediaries(tenantId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const rows = await tx.intermediary.findMany({ orderBy: { createdAt: 'asc' } });
      const users = await tx.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, name: true } }).catch(() => []);
      const accr = await tx.commissionAccrual.findMany();
      const pols = await tx.policy.findMany({ where: { intermediaryId: { not: null } }, select: { intermediaryId: true, premiumPaisa: true, status: true } });
      return rows.map((r) => ({
        id: r.id, type: r.type, licenceNo: r.licenceNo, licenceExpiry: r.licenceExpiry, status: r.status, name: users.find((u) => u.id === r.userId)?.name ?? null,
        policies: pols.filter((p) => p.intermediaryId === r.id).length, premiumPaisa: pols.filter((p) => p.intermediaryId === r.id && p.status === 'IN_FORCE').reduce((s, p) => s + num(p.premiumPaisa), 0),
        commissionPayablePaisa: accr.filter((x) => x.intermediaryId === r.id).reduce((s, x) => s + num(x.amountPaisa), 0),
      }));
    });
  }
  async rules(tenantId: string) { return this.prisma.withTenant(tenantId, (tx) => tx.commissionRule.findMany({ orderBy: [{ line: 'asc' }, { intermediaryType: 'asc' }] })); }

  async setStatus(a: AuthContext, cid: string, id: string, status: 'ACTIVE' | 'SUSPENDED') {
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const r = await tx.intermediary.findUnique({ where: { id } });
      if (!r) throw new NotFoundException('Intermediary not found');
      if (r.status === status) throw new ConflictException(`Already ${status}`);
      await tx.intermediary.update({ where: { id }, data: { status } });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: `intermediary.${status.toLowerCase()}`, entityType: 'intermediary', entityId: id, correlationId: cid });
      return { id, status };
    });
  }
}
