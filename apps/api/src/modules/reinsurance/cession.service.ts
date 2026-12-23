import { Injectable } from '@nestjs/common';
import { cede, credit, debit, entry, type Cession, type GrossEntry } from '@rokkhok/kernel';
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
    return n;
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
