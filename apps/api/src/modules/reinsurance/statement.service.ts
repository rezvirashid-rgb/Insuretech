import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { endOf, entry, monthsOf, quarterOf, startOf } from '@rokkhok/kernel';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { ACCOUNTS as A } from '../ledger/chart';
import { move } from '../finance/figures';
import { LedgerService } from '../ledger/ledger.service';
import { RecordsService } from '../ledger/records.service';
import { settingAt, type Treaty } from '../ledger/settings';

const n = (v: bigint | null | undefined) => Number(v ?? 0);
interface Part { line: string; fund: string; cohort: number | null; premium: number; commission: number; claims: number }

/** What each reinsurer gets or pays per quarter: premium − commission − claims we paid (ADR-020). Two signatures, like every payment. */
@Injectable()
export class StatementService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly clock: ClockService, private readonly ledger: LedgerService, private readonly records: RecordsService) {}

  private async parts(tx: Tx, reinsurer: string, quarter: string): Promise<Part[]> {
    const m = monthsOf(quarter);
    const rows = await tx.$queryRaw<{ line: string; fund: string; cohort: number | null; p: bigint; c: bigint; k: bigint }[]>`
      SELECT c.business_line AS line, g.fund, g.cohort, sum(c.premium_paisa)::bigint AS p, sum(c.commission_paisa)::bigint AS c, sum(c.paid_paisa)::bigint AS k
      FROM ri_cession c JOIN LATERAL (SELECT fund, cohort FROM ledger_line WHERE entry_id = c.gross_entry_id ORDER BY line_no LIMIT 1) g ON true
      WHERE c.reinsurer = ${reinsurer} AND c.entry_date >= ${startOf(m[0])} AND c.entry_date < ${endOf(m[2])} GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`;
    return rows.map((r) => ({ line: r.line, fund: r.fund, cohort: r.cohort, premium: Number(r.p), commission: Number(r.c), claims: Number(r.k) }));
  }
  private sums(p: Part[]) { const s = (k: 'premium' | 'commission' | 'claims') => p.reduce((t, x) => t + x[k], 0); return { premiumPaisa: s('premium'), commissionPaisa: s('commission'), claimsPaisa: s('claims'), balancePaisa: s('premium') - s('commission') - s('claims') }; }

  async overview(tenantId: string) {
    const now = await this.clock.now(tenantId);
    return this.prisma.withTenant(tenantId, async (tx) => {
      const treaty = await settingAt(tx, tenantId, 'TREATY', now), closed = await this.ledger.closedTo(tx, tenantId), settings = await tx.datedSetting.findMany({ where: { key: { in: ['TREATY', 'EVENT_COVER'] } } });
      const names = new Map(settings.flatMap((s) => (s.value as Treaty).reinsurers.map((r) => [r.code, r.name])));
      const by = await tx.$queryRaw<{ reinsurer: string; month: string; p: bigint; c: bigint; i: bigint; k: bigint }[]>`SELECT reinsurer, to_char(entry_date + interval '6 hours', 'YYYY-MM') AS month, sum(premium_paisa)::bigint AS p, sum(commission_paisa)::bigint AS c, sum(incurred_paisa)::bigint AS i, sum(paid_paisa)::bigint AS k FROM ri_cession GROUP BY 1, 2 ORDER BY 1, 2`;
      const quarters = new Map<string, { reinsurer: string; name: string; quarter: string; premiumPaisa: number; commissionPaisa: number; incurredPaisa: number; claimsPaisa: number; ready: boolean }>();
      for (const r of by) {
        const q = quarterOf(r.month), id = `${r.reinsurer}|${q}`, x = quarters.get(id) ?? { reinsurer: r.reinsurer, name: names.get(r.reinsurer) ?? r.reinsurer, quarter: q, premiumPaisa: 0, commissionPaisa: 0, incurredPaisa: 0, claimsPaisa: 0, ready: closed !== null && monthsOf(q)[2] <= closed };
        x.premiumPaisa += Number(r.p); x.commissionPaisa += Number(r.c); x.incurredPaisa += Number(r.i); x.claimsPaisa += Number(r.k); quarters.set(id, x);
      }
      const st = await tx.reinsurerStatement.findMany({ orderBy: [{ quarter: 'desc' }, { reinsurer: 'asc' }] });
      return { treaty, quarters: [...quarters.values()].map((q) => ({ ...q, balancePaisa: q.premiumPaisa - q.commissionPaisa - q.claimsPaisa })).sort((a, b) => b.quarter.localeCompare(a.quarter) || a.reinsurer.localeCompare(b.reinsurer)), statements: st.map((s) => ({ ...s, name: names.get(s.reinsurer) ?? s.reinsurer, premiumPaisa: n(s.premiumPaisa), commissionPaisa: n(s.commissionPaisa), claimsPaisa: n(s.claimsPaisa), balancePaisa: n(s.balancePaisa) })) };
    });
  }

  async prepare(a: AuthContext, cid: string, reinsurer: string, quarter: string) {
    const tenantId = a.tenantId!;
    return this.prisma.withTenant(tenantId, async (tx) => {
      const closed = await this.ledger.closedTo(tx, tenantId);
      if (!closed || monthsOf(quarter)[2] > closed) throw new ConflictException('A statement needs all three months of the quarter closed');
      const parts = await this.parts(tx, reinsurer, quarter);
      if (!parts.length) throw new NotFoundException('Nothing was passed to this reinsurer in this quarter');
      const s = this.sums(parts), data = { premiumPaisa: BigInt(s.premiumPaisa), commissionPaisa: BigInt(s.commissionPaisa), claimsPaisa: BigInt(s.claimsPaisa), balancePaisa: BigInt(s.balancePaisa), status: 'DRAFT', makerUserId: a.userId, letter: null, letterRunId: null };
      const old = await tx.reinsurerStatement.findUnique({ where: { tenantId_reinsurer_quarter: { tenantId, reinsurer, quarter } } });
      if (old?.status === 'SETTLED') throw new ConflictException('This statement is already settled');
      const r = old ? await tx.reinsurerStatement.update({ where: { id: old.id }, data }) : await tx.reinsurerStatement.create({ data: { tenantId, reinsurer, quarter, ...data } });
      await this.audit.record(tx, { tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'reinsurance.statement_prepared', entityType: 'reinsurer_statement', entityId: r.id, after: { reinsurer, quarter, ...s }, correlationId: cid });
      return { ...r, ...s };
    });
  }

  async letter(a: AuthContext, cid: string, id: string, text: string) { return this.prisma.withTenant(a.tenantId!, (tx) => this.setLetter(tx, a, cid, id, text)); }
  /** A letter belongs to the figures it was written for: `balance` must still be the balance. */
  async setLetter(tx: Tx, a: AuthContext, cid: string, id: string, text: string, runId?: string, balance?: number) {
    const u = await tx.reinsurerStatement.updateMany({ where: { id, status: 'DRAFT', ...(balance === undefined ? {} : { balancePaisa: BigInt(balance) }) }, data: { letter: text, letterRunId: runId ?? null } });
    if (!u.count) throw new ConflictException('This statement is settled or was prepared again');
    await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'reinsurance.letter_changed', entityType: 'reinsurer_statement', entityId: id, after: { byAgent: !!runId }, correlationId: cid });
    return { id, letter: text };
  }

  async settle(a: AuthContext, cid: string, id: string, note: string) {
    const tenantId = a.tenantId!, now = await this.clock.now(tenantId);
    return this.prisma.withTenant(tenantId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId}))`;
      const r = await tx.reinsurerStatement.findUnique({ where: { id } });
      if (!r) throw new NotFoundException('Statement not found');
      if (r.status !== 'DRAFT') throw new ConflictException(`This statement is ${r.status}`);
      if (r.makerUserId === a.userId) throw new ForbiddenException('The person who prepared the statement cannot settle it');
      const parts = await this.parts(tx, r.reinsurer, r.quarter), s = this.sums(parts);
      if (s.balancePaisa !== n(r.balancePaisa) || s.premiumPaisa !== n(r.premiumPaisa) || s.claimsPaisa !== n(r.claimsPaisa)) throw new ConflictException('The figures changed; please prepare the statement again');
      const providerRef = `REINS-${randomBytes(6).toString('hex')}`;
      const d = await this.records.decide(tx, { tenantId, kind: 'PAYMENT_RELEASE', subjectType: 'reinsurer_statement', subjectId: id, outcome: s.balancePaisa >= 0 ? 'PAID_TO_REINSURER' : 'RECEIVED_FROM_REINSURER', by: { type: 'PERSON', userId: a.userId, authority: 'FINANCE_CHECKER' }, at: now, amountPaisa: Math.abs(s.balancePaisa), reason: note });
      const u = await tx.reinsurerStatement.update({ where: { id }, data: { status: 'SETTLED', checkerUserId: a.userId, settledAt: now, providerRef, decisionId: d.id } });
      const lines = parts.flatMap((p) => [...move(A.RI_PAYABLE, A.CASH, p.premium - p.commission, p), ...move(A.CASH, A.RI_RECOVERABLE, p.claims, p)]);
      if (lines.length) await this.ledger.post(tx, { tenantId, kind: 'RI_SETTLED', at: now, description: `Statement ${r.quarter} settled with ${r.reinsurer}`, source: { type: 'reinsurer_statement', id }, businessLine: 'COMPANY', decisionId: d.id, correlationId: cid, lines: entry(...lines) });
      await this.audit.record(tx, { tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'reinsurance.settled', entityType: 'reinsurer_statement', entityId: id, after: { providerRef, balance: s.balancePaisa }, reason: note, correlationId: cid });
      return { ...u, ...s };
    });
  }
}
