import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { aboveLimit, allocate, cede, credit, debit, endOf, entry, monthOf, shiftMonth, startOf, type Cession, type EventCover, type GrossEntry } from '@rokkhok/kernel';
import { ClockService } from '../../platform/clock/clock.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { ACCOUNTS as A } from '../ledger/chart';
import { LedgerService, type LedgerLine } from '../ledger/ledger.service';
import { settingAt, type Treaty } from '../ledger/settings';

interface GrossRow { id: string; seq: number; at: Date; claimId: string | null; line: string; fund: string; cohort: number | null; premium: bigint; incurred: bigint; paid: bigint }
export interface Missing { policyId: string; treatyId: string; gross: GrossRow; rows: Cession[] }

/**
 * Quota share as it happens (ADR-020): every premium and claim entry of a reinsured policy gets the reinsurers' part.
 * A policy keeps the treaty that was in force on its first day. Running this again adds nothing.
 */
@Injectable()
export class CessionService {
  constructor(private readonly prisma: PrismaService, private readonly clock: ClockService, private readonly ledger: LedgerService) {}

  /** Policies with an entry that may still need a share. */
  private async candidates(tx: Tx): Promise<string[]> {
    return (await tx.$queryRaw<{ id: string }[]>`
      SELECT DISTINCT e.policy_id AS id FROM ledger_entry e JOIN ledger_line l ON l.entry_id = e.id JOIN policy p ON p.id = e.policy_id
      WHERE p.line IN ('HEALTH','MOTOR','CLIMATE') AND p.starts_at IS NOT NULL AND e.kind NOT IN ('RI_CEDED')
        AND (l.account_code IN (${A.PREMIUM}, ${A.CLAIMS_INCURRED}) OR (l.account_code = ${A.CLAIMS_PAYABLE} AND e.kind = 'CLAIM_PAID'))
        AND NOT EXISTS (SELECT 1 FROM ri_cession c WHERE c.gross_entry_id = e.id)`).map((r) => r.id);
  }

  /** What is still missing for one policy, worked out from all of its entries. */
  private async missing(tx: Tx, tenantId: string, policyId: string): Promise<Missing[]> {
    const p = await tx.policy.findUniqueOrThrow({ where: { id: policyId }, select: { startsAt: true, line: true } });
    const done = await tx.riCession.findMany({ where: { policyId }, select: { grossEntryId: true, reinsurer: true, treatyId: true } });
    const treaty = done.length ? await tx.datedSetting.findUniqueOrThrow({ where: { id: done[0].treatyId } }) : await settingAt(tx, tenantId, 'TREATY', p.startsAt!);
    if (!treaty) return [];
    const t = treaty.value as Treaty, cedeBps = t.lines[p.line as 'HEALTH' | 'MOTOR' | 'CLIMATE'];
    if (!cedeBps) return [];
    const gross = await tx.$queryRaw<GrossRow[]>`
      SELECT e.id, e.seq, e.entry_date AS at, e.claim_id AS "claimId", min(l.business_line) AS line, min(l.fund) AS fund, min(l.cohort) AS cohort,
        coalesce(sum(l.credit_paisa - l.debit_paisa) FILTER (WHERE l.account_code = ${A.PREMIUM}), 0)::bigint AS premium,
        coalesce(sum(l.debit_paisa - l.credit_paisa) FILTER (WHERE l.account_code = ${A.CLAIMS_INCURRED}), 0)::bigint AS incurred,
        coalesce(sum(l.debit_paisa - l.credit_paisa) FILTER (WHERE l.account_code = ${A.CLAIMS_PAYABLE} AND e.kind = 'CLAIM_PAID'), 0)::bigint AS paid
      FROM ledger_entry e JOIN ledger_line l ON l.entry_id = e.id WHERE e.policy_id = ${policyId}::uuid AND e.kind <> 'RI_CEDED' GROUP BY e.id, e.seq, e.entry_date, e.claim_id ORDER BY e.seq`;
    const g: GrossEntry[] = gross.map((e) => ({ id: e.id, claimId: e.claimId, premium: Number(e.premium), incurred: Number(e.incurred), paid: Number(e.paid) }));
    const have = new Set(done.map((d) => `${d.grossEntryId}|${d.reinsurer}`));
    const rows = cede(g, { cedeBps, commissionBps: t.commissionBps, reinsurers: t.reinsurers }).filter((c) => !have.has(`${c.entryId}|${c.reinsurer}`));
    return gross.filter((e) => rows.some((r) => r.entryId === e.id)).map((e) => ({ policyId, treatyId: treaty.id, gross: e, rows: rows.filter((r) => r.entryId === e.id) }));
  }

  /** Number of entries whose share has not been booked. Zero is a condition for closing a month. */
  async pending(tx: Tx, tenantId: string): Promise<number> {
    let n = 0;
    for (const id of await this.candidates(tx)) n += (await this.missing(tx, tenantId, id)).length;
    return n + (await this.eventShares(tx, tenantId)).length + (await this.premiumsDue(tx, tenantId)).length;
  }

  /**
   * Cover above a limit (ADR-026). An event's loss is what its claims cost less the fixed share; the part above the limit is
   * the reinsurer's. Booked as the difference to what was booked before, so claims that change are followed both ways.
   */
  private async eventShares(tx: Tx, tenantId: string) {
    const rows = await tx.$queryRaw<{ id: string; no: number; openedAt: Date; fund: string; incurred: bigint; paid: bigint; si: bigint; sp: bigint }[]>`
      SELECT v.id, v.no, v.opened_at AS "openedAt", min(l.fund) AS fund,
        coalesce(sum(l.debit_paisa - l.credit_paisa) FILTER (WHERE l.account_code = ${A.CLAIMS_INCURRED}), 0)::bigint AS incurred,
        coalesce(sum(l.debit_paisa - l.credit_paisa) FILTER (WHERE l.account_code = ${A.CLAIMS_PAYABLE} AND e.kind = 'CLAIM_PAID'), 0)::bigint AS paid,
        coalesce((SELECT sum(c.incurred_paisa) FROM ri_cession c JOIN climate_payment p ON p.claim_id = c.claim_id WHERE p.event_id = v.id AND c.event_id IS NULL), 0)::bigint AS si,
        coalesce((SELECT sum(c.paid_paisa) FROM ri_cession c JOIN climate_payment p ON p.claim_id = c.claim_id WHERE p.event_id = v.id AND c.event_id IS NULL), 0)::bigint AS sp
      FROM climate_event v JOIN climate_payment pm ON pm.event_id = v.id JOIN ledger_entry e ON e.claim_id = pm.claim_id AND e.kind <> 'RI_CEDED' JOIN ledger_line l ON l.entry_id = e.id
      WHERE v.tenant_id = ${tenantId}::uuid GROUP BY v.id, v.no, v.opened_at ORDER BY v.no`;
    const out: { eventId: string; no: number; fund: string; settingId: string; reinsurer: string; incurred: number; paid: number }[] = [];
    for (const v of rows) {
      const s = await settingAt(tx, tenantId, 'EVENT_COVER', v.openedAt);
      if (!s) continue;
      const cover = s.value as EventCover & { reinsurers: { code: string; shareBps: number }[] }, w = cover.reinsurers.map((r) => r.shareBps);
      const inc = allocate(aboveLimit(Number(v.incurred - v.si), cover), w), pd = allocate(aboveLimit(Number(v.paid - v.sp), cover), w);
      const done = await tx.riCession.groupBy({ by: ['reinsurer'], where: { eventId: v.id }, _sum: { incurredPaisa: true, paidPaisa: true } });
      cover.reinsurers.forEach((r, i) => {
        const d = done.find((x) => x.reinsurer === r.code)?._sum, incurred = inc[i] - Number(d?.incurredPaisa ?? 0), paid = pd[i] - Number(d?.paidPaisa ?? 0);
        if (incurred || paid) out.push({ eventId: v.id, no: v.no, fund: v.fund, settingId: s.id, reinsurer: r.code, incurred, paid });
      });
    }
    return out;
  }

  /** The price of that cover, month by month, from the month the first climate cover was sold. */
  private async premiumsDue(tx: Tx, tenantId: string) {
    const now = await this.clock.now(tenantId);
    const first = await tx.$queryRaw<{ at: Date; fund: string }[]>`SELECT e.entry_date AS at, l.fund FROM ledger_line l JOIN ledger_entry e ON e.id = l.entry_id WHERE l.account_code = ${A.PREMIUM} AND l.business_line = 'CLIMATE' AND e.tenant_id = ${tenantId}::uuid ORDER BY e.entry_date LIMIT 1`;
    if (!first.length) return [];
    const have = new Set((await tx.riCession.findMany({ where: { premiumMonth: { not: null } }, select: { premiumMonth: true, reinsurer: true } })).map((r) => `${r.premiumMonth}|${r.reinsurer}`));
    const out: { month: string; at: Date; fund: string; settingId: string; reinsurer: string; premium: number }[] = [];
    for (let m = monthOf(first[0].at); m <= monthOf(now); m = shiftMonth(m, 1)) {
      const at = new Date(Math.max(startOf(m).getTime(), first[0].at.getTime())), s = await settingAt(tx, tenantId, 'EVENT_COVER', new Date(Math.min(endOf(m).getTime() - 1, now.getTime())));
      if (!s) continue;
      const c = s.value as { monthlyPremiumPaisa: number; reinsurers: { code: string; shareBps: number }[] }, parts = allocate(c.monthlyPremiumPaisa, c.reinsurers.map((r) => r.shareBps));
      c.reinsurers.forEach((r, i) => { if (parts[i] && !have.has(`${m}|${r.code}`)) out.push({ month: m, at, fund: first[0].fund, settingId: s.id, reinsurer: r.code, premium: parts[i] }); });
    }
    return out;
  }

  private async bookCover(tx: Tx, tenantId: string, cid?: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId}))`;
    const now = await this.clock.now(tenantId);
    const pair = (dr: string, cr: string, v: number, fund: string): LedgerLine[] => (v === 0 ? [] : v > 0 ? [debit(dr, v, fund), credit(cr, v, fund)] : [debit(cr, -v, fund), credit(dr, -v, fund)]);
    const book = async (at: Date, description: string, lines: LedgerLine[], row: { reinsurer: string; settingId: string; eventId?: string; premiumMonth?: string; premium?: number; incurred?: number; paid?: number }) => {
      const id = randomUUID(), e = await this.ledger.post(tx, { tenantId, kind: 'RI_CEDED', at, description, source: { type: row.eventId ? 'event_cover_share' : 'event_cover_premium', id }, businessLine: 'CLIMATE', correlationId: cid, lines: entry(...lines) });
      await tx.riCession.create({ data: { tenantId, grossEntryId: e.id, treatyId: row.settingId, reinsurer: row.reinsurer, eventId: row.eventId, premiumMonth: row.premiumMonth, businessLine: 'CLIMATE', entryDate: e.entryDate, premiumPaisa: BigInt(row.premium ?? 0), commissionPaisa: 0n, incurredPaisa: BigInt(row.incurred ?? 0), paidPaisa: BigInt(row.paid ?? 0) } });
    };
    const shares = await this.eventShares(tx, tenantId), due = await this.premiumsDue(tx, tenantId);
    for (const s of shares) await book(now, `Cover above a limit: ${s.reinsurer} share of event ${s.no}`, [...pair(A.RI_CLAIMS, A.RI_CLAIMS_SHARE, s.incurred, s.fund), ...pair(A.RI_RECOVERABLE, A.RI_CLAIMS, s.paid, s.fund)], { reinsurer: s.reinsurer, settingId: s.settingId, eventId: s.eventId, incurred: s.incurred, paid: s.paid });
    for (const d of due) await book(d.at, `Premium for cover above a limit, ${d.month}, ${d.reinsurer}`, pair(A.CEDED_PREMIUM, A.RI_PAYABLE, d.premium, d.fund), { reinsurer: d.reinsurer, settingId: d.settingId, premiumMonth: d.month, premium: d.premium });
    return shares.length + due.length;
  }

  async run(tenantId: string, cid?: string) {
    const ids = await this.prisma.withTenant(tenantId, (tx) => this.candidates(tx));
    let entries = 0;
    for (const id of ids) {
      // One short transaction per policy, under the insurer's ledger lock, so two runs at once cannot both add a share.
      entries += await this.prisma.withTenant(tenantId, async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId}))`;
        const todo = await this.missing(tx, tenantId, id);
        for (const m of todo) await this.book(tx, tenantId, m, cid);
        return todo.length;
      });
    }
    entries += await this.prisma.withTenant(tenantId, (tx) => this.bookCover(tx, tenantId, cid));
    return { policies: ids.length, entries };
  }

  private async book(tx: Tx, tenantId: string, m: Missing, cid?: string) {
    const sum = (k: 'premium' | 'commission' | 'incurred' | 'paid') => m.rows.reduce((s, r) => s + r[k], 0);
    const pair = (dr: string, cr: string, v: number): LedgerLine[] => (v === 0 ? [] : v > 0 ? [debit(dr, v, m.gross.fund), credit(cr, v, m.gross.fund)] : [debit(cr, -v, m.gross.fund), credit(dr, -v, m.gross.fund)]);
    const lines = [...pair(A.CEDED_PREMIUM, A.RI_PAYABLE, sum('premium')), ...pair(A.RI_PAYABLE, A.RI_COMMISSION, sum('commission')), ...pair(A.RI_CLAIMS, A.RI_CLAIMS_SHARE, sum('incurred')), ...pair(A.RI_RECOVERABLE, A.RI_CLAIMS, sum('paid'))];
    // Shares of two reinsurers can shift by a paisa and cancel out in total: then there are rows but no entry.
    const e = lines.length ? await this.ledger.post(tx, { tenantId, kind: 'RI_CEDED', at: m.gross.at, description: `Reinsurers’ share of entry ${m.gross.seq}`, source: { type: 'ledger_entry', id: m.gross.id }, policyId: m.policyId, claimId: m.gross.claimId ?? undefined, businessLine: m.gross.line, cohort: m.gross.cohort, correlationId: cid, lines: entry(...lines) }) : null;
    await tx.riCession.createMany({ data: m.rows.map((r) => ({ tenantId, grossEntryId: m.gross.id, policyId: m.policyId, claimId: m.gross.claimId, treatyId: m.treatyId, reinsurer: r.reinsurer, businessLine: m.gross.line, entryDate: e?.entryDate ?? m.gross.at, premiumPaisa: BigInt(r.premium), commissionPaisa: BigInt(r.commission), incurredPaisa: BigInt(r.incurred), paidPaisa: BigInt(r.paid) })) });
  }
}
