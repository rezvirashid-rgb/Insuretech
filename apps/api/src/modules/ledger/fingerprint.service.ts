import { Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { canonical, GENESIS_HASH } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';

const sha = (v: unknown) => createHash('sha256').update(canonical(v)).digest('hex');
const HOUR = 3600000;
/** Calendar day in Dhaka (UTC+6). */
const day = (d: Date) => new Date(d.getTime() + 6 * HOUR).toISOString().slice(0, 10);

export interface BookEntry { seq: number; entryDate: string; kind: string; description: string; sourceType: string; sourceId: string; policyId: string | null; claimId: string | null; decisionId: string | null; reversesEntryId: string | null; lines: (string | number | null)[][] }
export const entryHash = (e: BookEntry) => sha([e.seq, e.entryDate, e.kind, e.description, e.sourceType, e.sourceId, e.policyId, e.claimId, e.decisionId, e.reversesEntryId, e.lines]);
export const sealHash = (prev: string, tenantCode: string, sealNo: number, fromSeq: number, toSeq: number, entries: BookEntry[]) => sha([prev, tenantCode, sealNo, fromSeq, toSeq, entries.map(entryHash)]);

/**
 * Glass insurer (idea 1). A seal is a hash over every ledger entry since the previous seal, chained to it.
 * Anyone who saved yesterday's hash can later prove that nothing sealed by then has been changed or removed.
 * What it does not prove: that every real transaction was entered. Bank reconciliation does that.
 * `scripts/verify-books.cjs` repeats this check without our server.
 */
@Injectable()
export class FingerprintService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Fingerprint');
  private timer?: NodeJS.Timeout;
  constructor(private readonly prisma: PrismaService, private readonly clock: ClockService) {}

  onModuleInit() {
    if (process.env.OUTBOX_POLL === 'off') return;
    this.timer = setInterval(() => void this.sealFinishedDays().catch((e) => this.log.error(e)), HOUR);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  /** Hourly job: seals each insurer's books once a day has ended. */
  async sealFinishedDays() {
    const tenants = await this.prisma.withSystem('daily seal', (tx) => tx.tenant.findMany({ select: { id: true } }));
    for (const t of tenants) {
      const now = await this.clock.now(t.id);
      const open = await this.prisma.withTenant(t.id, async (tx) => { const last = await this.last(tx); return tx.ledgerEntry.findFirst({ where: { seq: { gt: last?.toSeq ?? 0 } }, orderBy: { seq: 'asc' }, select: { entryDate: true } }); });
      if (open && day(open.entryDate) < day(now)) await this.seal(t.id);
    }
  }

  private last(tx: Tx) { return tx.bookFingerprint.findFirst({ orderBy: { sealNo: 'desc' } }); }
  private async load(tx: Tx, fromSeq: number, toSeq: number): Promise<BookEntry[]> {
    const rows = await tx.ledgerEntry.findMany({ where: { seq: { gte: fromSeq, lte: toSeq } }, include: { lines: { orderBy: { lineNo: 'asc' } } }, orderBy: { seq: 'asc' } });
    return rows.map((e) => ({
      seq: e.seq, entryDate: e.entryDate.toISOString(), kind: e.kind, description: e.description, sourceType: e.sourceType, sourceId: e.sourceId, policyId: e.policyId, claimId: e.claimId, decisionId: e.decisionId, reversesEntryId: e.reversesEntryId,
      lines: e.lines.map((l) => [l.lineNo, l.accountCode, Number(l.debitPaisa), Number(l.creditPaisa), l.fund, l.businessLine, l.cohort]),
    }));
  }

  async seal(tenantId: string) {
    const now = await this.clock.now(tenantId);
    return this.prisma.withTenant(tenantId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId}))`; // no entry can be posted while we seal
      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      const last = await this.last(tx);
      const top = await tx.ledgerEntry.findFirst({ orderBy: { seq: 'desc' }, select: { seq: true } });
      const fromSeq = (last?.toSeq ?? 0) + 1;
      if (!top || top.seq < fromSeq) return { sealed: false as const, reason: 'Nothing new to seal' };
      const entries = await this.load(tx, fromSeq, top.seq);
      const sealNo = (last?.sealNo ?? 0) + 1, prevHash = last?.hash ?? GENESIS_HASH;
      const debit = entries.reduce((s, e) => s + e.lines.reduce((t, l) => t + (l[2] as number), 0), 0);
      const hash = sealHash(prevHash, tenant.code, sealNo, fromSeq, top.seq, entries);
      await tx.bookFingerprint.create({ data: { tenantId, sealNo, fromSeq, toSeq: top.seq, entryCount: entries.length, debitPaisa: BigInt(debit), prevHash, hash, sealedAt: now } });
      return { sealed: true as const, sealNo, entries: entries.length, hash };
    });
  }

  /** Recomputes every seal from the entries stored now. */
  async verify(tenantId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
      const seals = await tx.bookFingerprint.findMany({ orderBy: { sealNo: 'asc' } });
      let prev = GENESIS_HASH, next = 1, brokenSeal: number | null = null;
      for (const s of seals) {
        const entries = await this.load(tx, s.fromSeq, s.toSeq);
        const whole = s.fromSeq === next && entries.length === s.toSeq - s.fromSeq + 1 && entries.length === s.entryCount;
        if (!whole || s.prevHash !== prev || sealHash(prev, tenant.code, s.sealNo, s.fromSeq, s.toSeq, entries) !== s.hash) { brokenSeal = s.sealNo; break; }
        prev = s.hash; next = s.toSeq + 1;
      }
      const sealedTo = seals.at(-1)?.toSeq ?? 0;
      return {
        insurer: tenant.name, code: tenant.code, ok: brokenSeal === null, brokenSeal, waitingToBeSealed: await tx.ledgerEntry.count({ where: { seq: { gt: sealedTo } } }),
        seals: seals.map((s) => ({ sealNo: s.sealNo, fromSeq: s.fromSeq, toSeq: s.toSeq, entryCount: s.entryCount, sealedAt: s.sealedAt, prevHash: s.prevHash, hash: s.hash })),
      };
    });
  }
  async verifyByCode(code: string) {
    const t = await this.prisma.withSystem('public book check', (tx) => tx.tenant.findUnique({ where: { code: code.toUpperCase() }, select: { id: true } }));
    if (!t) throw new NotFoundException('Unknown insurer');
    return this.verify(t.id);
  }

  /** Full export for an auditor, who can recompute every hash offline. Holds references, never personal data. */
  async export(code: string) {
    const v = await this.verifyByCode(code);
    const t = await this.prisma.withSystem('auditor book export', (tx) => tx.tenant.findUniqueOrThrow({ where: { code: v.code }, select: { id: true } }));
    return { format: 'rokkhok-books-1', insurer: v.code, seals: v.seals, entries: await this.prisma.withTenant(t.id, (tx) => this.load(tx, 1, v.seals.at(-1)?.toSeq ?? 0)) };
  }
}
