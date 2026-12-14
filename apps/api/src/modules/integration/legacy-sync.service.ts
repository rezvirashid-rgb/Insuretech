import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ClockService } from '../../platform/clock/clock.service';
import { OutboxService, type DomainEvent } from '../../platform/outbox/outbox.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { LegacyCoreAdapter } from './legacy-core.adapter';

const MAX_ATTEMPTS = 5;
const backoffMs = (attempts: number) => Math.min(5000 * 2 ** attempts, 5 * 60000);
const num = (v: bigint | number) => Number(v);

/**
 * System-of-engagement sync. For tenants whose core is LEGACY, Rokkhok keeps a shadow record and pushes policy issuance
 * and claim intimation to the insurer's core. Retries with backoff, idempotent keys, and an ID map (legacyRef) per entity.
 */
@Injectable()
export class LegacySyncService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('LegacySync');
  private timer?: NodeJS.Timeout;
  constructor(private readonly prisma: PrismaService, private readonly outbox: OutboxService, private readonly adapter: LegacyCoreAdapter, private readonly clock: ClockService) {}

  onModuleInit() {
    this.outbox.bus.on('PolicyIssued', (e: DomainEvent) => void this.enqueue(e, 'POLICY', (e.payload as { policyId: string }).policyId).catch((x) => this.log.error(x)));
    this.outbox.bus.on('ClaimIntimated', (e: DomainEvent) => void this.enqueue(e, 'CLAIM', (e.payload as { claimId: string }).claimId).catch((x) => this.log.error(x)));
    if (process.env.OUTBOX_POLL !== 'off' && process.env.LEGACY_CORE_URL) this.timer = setInterval(() => void this.drain().catch((x) => this.log.error(x)), 3000);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  /** Idempotent: one sync row per entity, created only for LEGACY tenants. */
  async enqueue(e: DomainEvent, entityType: 'POLICY' | 'CLAIM', entityId: string) {
    if (!e.tenantId) return;
    await this.prisma.withSystem('legacy enqueue', async (tx) => {
      const t = await tx.tenant.findUnique({ where: { id: e.tenantId! } });
      if (t?.coreMode !== 'LEGACY') return;
      await tx.legacySync.upsert({ where: { entityType_entityId: { entityType, entityId } }, update: {}, create: { tenantId: e.tenantId!, entityType, entityId } });
    });
  }

  /** Processes due rows. Policies first so claims can reference the mapped legacy policy number. */
  async drain(tenantId?: string) {
    const now = new Date();
    const rows = await this.prisma.withSystem('legacy drain list', (tx) =>
      tx.legacySync.findMany({ where: { status: 'PENDING', nextAttemptAt: { lte: now }, ...(tenantId ? { tenantId } : {}) }, orderBy: [{ entityType: 'desc' }, { createdAt: 'asc' }], take: 50 }));
    const result = { synced: 0, failed: 0, deferred: 0 };
    for (const r of rows) {
      try {
        const ref = await this.push(r.entityType, r.entityId, r.id);
        if (ref === null) { result.deferred++; continue; }
        await this.prisma.withSystem('legacy synced', (tx) => tx.legacySync.update({ where: { id: r.id }, data: { status: 'SYNCED', legacyRef: ref, attempts: { increment: 1 }, lastError: null, syncedAt: new Date() } }));
        result.synced++;
      } catch (err) {
        const attempts = r.attempts + 1;
        await this.prisma.withSystem('legacy failed', (tx) => tx.legacySync.update({ where: { id: r.id }, data: { attempts, lastError: String(err).slice(0, 300), status: attempts >= MAX_ATTEMPTS ? 'FAILED' : 'PENDING', nextAttemptAt: new Date(Date.now() + backoffMs(attempts)) } }));
        result.failed++;
      }
    }
    return result;
  }

  /** Returns the legacy reference, or null if a dependency (the mapped policy) is not synced yet. */
  private async push(type: string, id: string, syncId: string): Promise<string | null> {
    const ctx = await this.prisma.withSystem('legacy load', async (tx) => {
      if (type === 'POLICY') {
        const p = await tx.policy.findUniqueOrThrow({ where: { id } });
        const v = await tx.productVersion.findUniqueOrThrow({ where: { id: p.productVersionId } });
        const party = p.partyId ? await tx.party.findUnique({ where: { id: p.partyId } }) : null;
        return { kind: 'POLICY' as const, payload: { externalRef: p.id, productCode: (v.definition as { code: string }).code, holderName: party?.fullName ?? 'Unknown', premium: num(p.premiumPaisa) / 100, sumAssured: (p.input as { sumAssured?: number }).sumAssured ? Number((p.input as { sumAssured: number }).sumAssured) / 100 : null, startDate: (p.startsAt ?? new Date()).toISOString().slice(0, 10), endDate: (p.endsAt ?? new Date()).toISOString().slice(0, 10) } };
      }
      const c = await tx.claim.findUniqueOrThrow({ where: { id } });
      const link = await tx.legacySync.findUnique({ where: { entityType_entityId: { entityType: 'POLICY', entityId: c.policyId } } });
      return { kind: 'CLAIM' as const, policyRef: link?.status === 'SYNCED' ? link.legacyRef : null, payload: { externalRef: c.id, kind: c.kind, amount: num(c.claimedPaisa) / 100, lossDate: c.lossDate.toISOString().slice(0, 10) } };
    });
    if (ctx.kind === 'POLICY') return (await this.adapter.issuePolicy(ctx.payload, `policy-${id}`)).legacyRef;
    if (!ctx.policyRef) return null;
    return (await this.adapter.intimateClaim({ ...ctx.payload, policyNo: ctx.policyRef }, `claim-${id}`)).legacyRef;
    void syncId;
  }

  async status(tenantId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const t = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      const rows = await tx.legacySync.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
      const by: Record<string, number> = { PENDING: 0, SYNCED: 0, FAILED: 0 };
      for (const r of rows) by[r.status]++;
      return { coreMode: t.coreMode, counts: by, rows: rows.map((r) => ({ id: r.id, entityType: r.entityType, entityId: r.entityId, legacyRef: r.legacyRef, status: r.status, attempts: r.attempts, lastError: r.lastError, syncedAt: r.syncedAt })) };
    });
  }

  /** Makes failed and waiting rows due now (operator action), then drains. */
  async retry(tenantId: string) {
    await this.prisma.withTenant(tenantId, (tx) => tx.legacySync.updateMany({ where: { status: { in: ['PENDING', 'FAILED'] } }, data: { status: 'PENDING', nextAttemptAt: new Date(), attempts: 0 } }));
    return this.drain(tenantId);
  }

  /** Compares each synced shadow policy against the legacy record. */
  async reconcile(tenantId: string) {
    const rows = await this.prisma.withTenant(tenantId, async (tx) => {
      const s = await tx.legacySync.findMany({ where: { entityType: 'POLICY', status: 'SYNCED' } });
      const pols = await tx.policy.findMany({ where: { id: { in: s.map((x) => x.entityId) } } });
      return s.map((x) => ({ sync: x, pol: pols.find((p) => p.id === x.entityId)! }));
    });
    const out = [];
    for (const { sync, pol } of rows) {
      try {
        const l = await this.adapter.getPolicy(sync.legacyRef!);
        const shadow = num(pol.premiumPaisa) / 100;
        out.push({ policyNumber: pol.number, legacyRef: sync.legacyRef, shadowPremium: shadow, legacyPremium: l.premium, match: Math.abs(shadow - l.premium) < 0.005 });
      } catch (e) { out.push({ policyNumber: pol.number, legacyRef: sync.legacyRef, match: false, error: String(e).slice(0, 120) }); }
    }
    return { checked: out.length, mismatches: out.filter((o) => !o.match).length, rows: out };
  }
}
