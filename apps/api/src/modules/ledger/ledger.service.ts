import { Injectable, NotFoundException } from '@nestjs/common';
import { assertBalanced, credit, dayOf, debit, endOf, entry, monthOf, reversal, shiftMonth, startOf, type LedgerLineInput, type PremiumSplit } from '@rokkhok/kernel';
import { Prisma } from '@prisma/client';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { ACCOUNTS as A } from './chart';

export type EntryKind = 'PREMIUM_RECEIVED' | 'PREMIUM_BILLED' | 'INSTALMENT_RECEIVED' | 'PREMIUM_WRITTEN_OFF' | 'ENDORSEMENT_CREDIT' | 'REFUND_PAID' | 'HELP_GIVEN' | 'REWARD_PAID' | 'COMMISSION_ACCRUED' | 'COMMISSION_CLAWED_BACK'
  | 'RESERVE_CHANGED' | 'CLAIM_APPROVED' | 'CLAIM_PAID' | 'REVERSAL'
  | 'MONTH_END_PREMIUM' | 'MONTH_END_COMMISSION' | 'MONTH_END_UNREPORTED' | 'MONTH_END_REINSURANCE' | 'YEAR_END' | 'JOURNAL' | 'RI_CEDED' | 'RI_SETTLED';
/** Entries made by the close itself. Management figures of a year leave YEAR_END out: it only moves the result to equity. */
export type LedgerLine = LedgerLineInput & { businessLine?: string; cohort?: number | null };
export interface PostInput {
  tenantId: string; kind: EntryKind; at: Date; description: string; source: { type: string; id: string }; lines: LedgerLine[]; businessLine: string; cohort?: number | null;
  policyId?: string; claimId?: string; decisionId?: string; reversesEntryId?: string; correlationId?: string;
}
export type Money = { policyId: string; tenantId: string; businessLine: string; fund: string; cohort: number; at: Date; cid?: string };

const income = (s: PremiumSplit, fund: string, side: typeof debit) => [side(A.PREMIUM, s.net, fund), side(A.VAT_PAYABLE, s.vat, fund), side(A.STAMP_PAYABLE, s.stamp, fund), side(A.POLICY_FEES, s.fee, fund)];

/**
 * The only code that writes to the books (ADR-012). Balance is checked three times: here in the kernel, at
 * commit by the database, and again by the trial balance. Every method runs inside the caller's transaction,
 * so money and the event that caused it are saved together or not at all.
 */
@Injectable()
export class LedgerService {
  constructor(private readonly prisma: PrismaService) {}

  async post(tx: Tx, p: PostInput) {
    assertBalanced(p.lines);
    // Same lock as the insurer's audit chain: one lock per insurer means the two can never deadlock each other.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${p.tenantId}))`;
    // A closed month is final. Something that belongs to it goes into the next open month and says so (ADR-019).
    const closed = await this.closedTo(tx, p.tenantId);
    if (closed && monthOf(p.at) <= closed) p = { ...p, at: startOf(shiftMonth(closed, 1)), description: `${p.description} (belongs to ${dayOf(p.at)})` };
    const last = await tx.ledgerEntry.findFirst({ where: { tenantId: p.tenantId }, orderBy: { seq: 'desc' }, select: { seq: true } });
    return tx.ledgerEntry.create({
      data: {
        tenantId: p.tenantId, seq: (last?.seq ?? 0) + 1, entryDate: p.at, kind: p.kind, description: p.description, sourceType: p.source.type, sourceId: p.source.id,
        policyId: p.policyId, claimId: p.claimId, decisionId: p.decisionId, reversesEntryId: p.reversesEntryId, correlationId: p.correlationId,
        lines: { create: p.lines.map((l, i) => ({ lineNo: i + 1, debitPaisa: BigInt(l.debit), creditPaisa: BigInt(l.credit), fund: l.fund, businessLine: l.businessLine ?? p.businessLine, cohort: l.cohort === undefined ? p.cohort : l.cohort, account: { connect: { tenantId_code: { tenantId: p.tenantId, code: l.account } } } })) },
      },
    });
  }

  /** The last closed month, or null while nothing is closed. */
  async closedTo(tx: Tx, tenantId: string) { return (await tx.accountingPeriod.findFirst({ where: { tenantId, status: 'CLOSED' }, orderBy: { month: 'desc' }, select: { month: true } }))?.month ?? null; }

  // ---- what happens in the business, as entries ----
  premiumReceived(tx: Tx, m: Money, s: PremiumSplit, paymentId: string, ref: string, decisionId?: string) {
    return this.post(tx, {
      tenantId: m.tenantId, kind: 'PREMIUM_RECEIVED', at: m.at, description: `Premium received, ${ref}`, source: { type: 'payment', id: paymentId }, policyId: m.policyId, businessLine: m.businessLine, cohort: m.cohort, decisionId, correlationId: m.cid,
      lines: entry(debit(A.CASH, s.total, m.fund), credit(A.PREMIUM, s.net, m.fund), credit(A.VAT_PAYABLE, s.vat, m.fund), credit(A.STAMP_PAYABLE, s.stamp, m.fund), credit(A.POLICY_FEES, s.fee, m.fund)),
    });
  }
  /** Later instalments of a policy just issued: written premium today, cash later (ADR-015). */
  premiumBilled(tx: Tx, m: Money, s: PremiumSplit, decisionId?: string) {
    if (s.total <= 0) return null;
    return this.post(tx, { ...this.base(m), kind: 'PREMIUM_BILLED', description: 'Remaining instalments of the year', source: { type: 'policy', id: m.policyId }, decisionId,
      lines: entry(debit(A.PREMIUM_RECEIVABLE, s.total, m.fund), ...income(s, m.fund, credit)) });
  }
  instalmentReceived(tx: Tx, m: Money, amount: number, paymentId: string, ref: string) {
    return this.post(tx, { ...this.base(m), kind: 'INSTALMENT_RECEIVED', description: `Instalment received, ${ref}`, source: { type: 'payment', id: paymentId },
      lines: entry(debit(A.CASH, amount, m.fund), credit(A.PREMIUM_RECEIVABLE, amount, m.fund)) });
  }
  /** Unpaid instalments of a lapsed policy leave the books, taxes included. */
  premiumWrittenOff(tx: Tx, m: Money, s: PremiumSplit, decisionId: string) {
    if (s.total <= 0) return null;
    return this.post(tx, { ...this.base(m), kind: 'PREMIUM_WRITTEN_OFF', description: 'Unpaid instalments after lapse', source: { type: 'policy', id: m.policyId }, decisionId,
      lines: entry(...income(s, m.fund, debit), credit(A.PREMIUM_RECEIVABLE, s.total, m.fund)) });
  }
  /** A smaller cover: first the instalments still owed go down, the rest is owed back to the customer. */
  endorsementCredit(tx: Tx, m: Money, s: PremiumSplit, offInstalments: number, endorsementId: string, decisionId: string) {
    return this.post(tx, { ...this.base(m), kind: 'ENDORSEMENT_CREDIT', description: 'Premium returned for a reduced cover', source: { type: 'endorsement', id: endorsementId }, decisionId,
      lines: entry(...income(s, m.fund, debit), credit(A.PREMIUM_RECEIVABLE, offInstalments, m.fund), credit(A.REFUNDS_PAYABLE, s.total - offInstalments, m.fund)) });
  }
  refundPaid(tx: Tx, m: Money, amount: number, obligationId: string, decisionId: string) {
    return this.post(tx, { ...this.base(m), kind: 'REFUND_PAID', description: 'Premium refund paid', source: { type: 'obligation', id: obligationId }, decisionId,
      lines: entry(debit(A.REFUNDS_PAYABLE, amount, m.fund), credit(A.CASH, amount, m.fund)) });
  }
  commissionClawedBack(tx: Tx, m: Money, amount: number, accrualId: string) {
    if (amount <= 0) return null;
    return this.post(tx, { ...this.base(m), kind: 'COMMISSION_CLAWED_BACK', description: 'Commission returned with refunded premium', source: { type: 'commission_accrual', id: accrualId },
      lines: entry(debit(A.COMMISSION_PAYABLE, amount, m.fund), credit(A.COMMISSION_EXPENSE, amount, m.fund)) });
  }
  /** Case reserve up (positive) or down (negative). The cost of a claim shows when it is reported, not when it is paid. */
  reserveChanged(tx: Tx, m: Money, claimId: string, claimNo: string, change: number, reserveId: string, decisionId: string) {
    const [up, amt] = [change > 0, Math.abs(change)];
    return this.post(tx, { ...this.base(m), kind: 'RESERVE_CHANGED', description: `Claim ${claimNo}: reserve ${up ? 'raised' : 'lowered'}`, source: { type: 'claim_reserve', id: reserveId }, claimId, decisionId,
      lines: up ? entry(debit(A.CLAIMS_INCURRED, amt, m.fund), credit(A.CLAIMS_RESERVE, amt, m.fund)) : entry(debit(A.CLAIMS_RESERVE, amt, m.fund), credit(A.CLAIMS_INCURRED, amt, m.fund)) });
  }
  private base(m: Money) { return { tenantId: m.tenantId, at: m.at, policyId: m.policyId, businessLine: m.businessLine, cohort: m.cohort, correlationId: m.cid }; }
  commissionAccrued(tx: Tx, m: Money, amount: number, accrualId: string) {
    if (amount <= 0) return null;
    return this.post(tx, {
      tenantId: m.tenantId, kind: 'COMMISSION_ACCRUED', at: m.at, description: 'Commission earned by the intermediary', source: { type: 'commission_accrual', id: accrualId }, policyId: m.policyId, businessLine: m.businessLine, cohort: m.cohort, correlationId: m.cid,
      lines: entry(debit(A.COMMISSION_EXPENSE, amount, m.fund), credit(A.COMMISSION_PAYABLE, amount, m.fund)),
    });
  }
  claimApproved(tx: Tx, m: Money, claimId: string, claimNo: string, amount: number, decisionId: string) {
    if (amount <= 0) return null;
    return this.post(tx, {
      tenantId: m.tenantId, kind: 'CLAIM_APPROVED', at: m.at, description: `Claim ${claimNo} approved`, source: { type: 'claim', id: claimId }, claimId, policyId: m.policyId, businessLine: m.businessLine, cohort: m.cohort, decisionId, correlationId: m.cid,
      lines: entry(debit(A.CLAIMS_INCURRED, amount, m.fund), credit(A.CLAIMS_PAYABLE, amount, m.fund)),
    });
  }
  claimPaid(tx: Tx, m: Money, claimId: string, claimNo: string, disbursementId: string, amount: number, decisionId: string) {
    if (amount <= 0) return null;
    return this.post(tx, {
      tenantId: m.tenantId, kind: 'CLAIM_PAID', at: m.at, description: `Claim ${claimNo} paid`, source: { type: 'disbursement', id: disbursementId }, claimId, policyId: m.policyId, businessLine: m.businessLine, cohort: m.cohort, decisionId, correlationId: m.cid,
      lines: entry(debit(A.CLAIMS_PAYABLE, amount, m.fund), credit(A.CASH, amount, m.fund)),
    });
  }

  /** Undoes the entry posted for a source with a mirror entry. Returns null when nothing was posted for it. */
  async reverse(tx: Tx, o: { tenantId: string; kind: EntryKind; source: { type: string; id: string }; at: Date; reason: string; decisionId?: string; cid?: string }) {
    const e = await tx.ledgerEntry.findUnique({ where: { tenantId_kind_sourceType_sourceId: { tenantId: o.tenantId, kind: o.kind, sourceType: o.source.type, sourceId: o.source.id } }, include: { lines: { orderBy: { lineNo: 'asc' } } } });
    if (!e) return null;
    return this.post(tx, {
      tenantId: o.tenantId, kind: 'REVERSAL', at: o.at, description: `Reverses entry ${e.seq}: ${o.reason}`, source: { type: 'ledger_entry', id: e.id }, reversesEntryId: e.id, policyId: e.policyId ?? undefined, claimId: e.claimId ?? undefined,
      decisionId: o.decisionId, businessLine: e.lines[0].businessLine, cohort: e.lines[0].cohort, correlationId: o.cid,
      lines: reversal(e.lines.map((l) => ({ account: l.accountCode, debit: Number(l.debitPaisa), credit: Number(l.creditPaisa), fund: l.fund }))),
    });
  }

  // ---- reading the books ----
  async trialBalance(tenantId: string, asOf?: Date) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const accounts = await tx.ledgerAccount.findMany({ orderBy: { code: 'asc' } });
      const until = asOf ?? new Date('9999-01-01');
      const sums = await tx.$queryRaw<{ code: string; fund: string; d: bigint; c: bigint }[]>`
        SELECT l.account_code AS code, l.fund, sum(l.debit_paisa)::bigint AS d, sum(l.credit_paisa)::bigint AS c
        FROM ledger_line l JOIN ledger_entry e ON e.id = l.entry_id WHERE e.entry_date <= ${until} GROUP BY 1, 2 ORDER BY 1, 2`;
      const rows = accounts.map((a) => { const s = sums.filter((x) => x.code === a.code); const d = s.reduce((t, x) => t + Number(x.d), 0), c = s.reduce((t, x) => t + Number(x.c), 0); return { code: a.code, name: a.name, nameBn: a.nameBn, type: a.type, debitPaisa: d, creditPaisa: c, balancePaisa: d - c }; });
      const funds: Record<string, number> = {};
      for (const s of sums) funds[s.fund] = (funds[s.fund] ?? 0) + Number(s.d) - Number(s.c);
      const debitPaisa = rows.reduce((t, r) => t + r.debitPaisa, 0), creditPaisa = rows.reduce((t, r) => t + r.creditPaisa, 0);
      const checks = asOf ? [] : await this.controls(tx, new Map(rows.map((r) => [r.code, r.balancePaisa])));
      return { rows, debitPaisa, creditPaisa, differencePaisa: debitPaisa - creditPaisa, balanced: debitPaisa === creditPaisa && Object.values(funds).every((v) => v === 0), funds: Object.keys(funds), checks };
    });
  }

  /** The same checks inside a transaction that is about to close a month. The trial balance itself is one of them. */
  async checksIn(tx: Tx) {
    const sums = await tx.$queryRaw<{ code: string; fund: string; v: bigint }[]>`SELECT account_code AS code, fund, sum(debit_paisa - credit_paisa)::bigint AS v FROM ledger_line GROUP BY 1, 2`;
    const bal = new Map<string, number>(), funds = new Map<string, number>();
    for (const s of sums) { bal.set(s.code, (bal.get(s.code) ?? 0) + Number(s.v)); funds.set(s.fund, (funds.get(s.fund) ?? 0) + Number(s.v)); }
    const off = [...funds.values()].reduce((t, v) => t + Math.abs(v), 0);
    return [{ name: 'The books balance in every fund', booksPaisa: off, operationsPaisa: 0, ok: off === 0 }, ...(await this.controls(tx, bal))];
  }

  /** Do the books agree with the operational tables? A break here means some flow moved money without an entry. */
  private async controls(tx: Tx, bal: Map<string, number>) {
    const pay = await tx.payment.aggregate({ where: { status: { in: ['CAPTURED', 'REFUNDED'] } }, _sum: { amountPaisa: true, refundedPaisa: true } });
    const dis = await tx.disbursement.groupBy({ by: ['status'], _sum: { amountPaisa: true } });
    const owed = await tx.obligation.groupBy({ by: ['kind', 'status'], _sum: { totalPaisa: true } });
    const res = await tx.claimReserve.aggregate({ _sum: { changePaisa: true } });
    const com = await tx.commissionAccrual.aggregate({ _sum: { amountPaisa: true } });
    const n = (v: bigint | null | undefined) => Number(v ?? 0);
    const ceded = await tx.riCession.aggregate({ _sum: { premiumPaisa: true, commissionPaisa: true, incurredPaisa: true, paidPaisa: true } });
    const helped = Number((await tx.climateHelp.aggregate({ where: { status: 'PAID' }, _sum: { amountPaisa: true } }))._sum.amountPaisa ?? 0);
    const rewarded = Number((await tx.rewardClaim.aggregate({ where: { status: 'PAID' }, _sum: { amountPaisa: true } }))._sum.amountPaisa ?? 0);
    const settled = await tx.reinsurerStatement.aggregate({ where: { status: 'SETTLED' }, _sum: { premiumPaisa: true, commissionPaisa: true, claimsPaisa: true, balancePaisa: true } });
    const journals = (await tx.journalRequest.findMany({ where: { status: 'POSTED' }, select: { lines: true } })).flatMap((j) => j.lines as unknown as { account: string; debitPaisa: number; creditPaisa: number }[]).filter((l) => l.account === A.CASH).reduce((s, l) => s + l.debitPaisa - l.creditPaisa, 0);
    const [c, st] = [ceded._sum, settled._sum];
    const released = n(dis.find((d) => d.status === 'RELEASED')?._sum.amountPaisa), all = dis.reduce((s, d) => s + n(d._sum.amountPaisa), 0);
    const of = (kind: string, ...st: string[]) => owed.filter((o) => o.kind === kind && st.includes(o.status)).reduce((s, o) => s + n(o._sum.totalPaisa), 0);
    const row = (name: string, books: number, operations: number) => ({ name, booksPaisa: books, operationsPaisa: operations, ok: books === operations });
    return [
      row('Cash = premiums received − refunds − claims paid − help and rewards ± journals and reinsurers', bal.get(A.CASH) ?? 0, n(pay._sum.amountPaisa) - n(pay._sum.refundedPaisa) - released - helped - rewarded - of('REFUND', 'PAID') + journals - n(st.balancePaisa)),
      row('Premium receivable = instalments still due', bal.get(A.PREMIUM_RECEIVABLE) ?? 0, of('PREMIUM', 'DUE')),
      row('Refunds payable = refunds not yet paid', -(bal.get(A.REFUNDS_PAYABLE) ?? 0), of('REFUND', 'DUE', 'PENDING_RELEASE', 'SENDING')),
      row('Claims reserve = case reserves of open claims', -(bal.get(A.CLAIMS_RESERVE) ?? 0), n(res._sum.changePaisa)),
      row('Claims payable = approved payouts not yet paid', -(bal.get(A.CLAIMS_PAYABLE) ?? 0), all - released),
      row('Commission payable = commission statements', -(bal.get(A.COMMISSION_PAYABLE) ?? 0), n(com._sum.amountPaisa)),
      row('Payable to reinsurers = premium passed on − their commission, not yet settled', -(bal.get(A.RI_PAYABLE) ?? 0), n(c.premiumPaisa) - n(c.commissionPaisa) - n(st.premiumPaisa) + n(st.commissionPaisa)),
      row('Reinsurers’ share of open claims = their part of claims not yet paid', bal.get(A.RI_CLAIMS) ?? 0, n(c.incurredPaisa) - n(c.paidPaisa)),
      row('Due from reinsurers = their part of claims paid, not yet settled', bal.get(A.RI_RECOVERABLE) ?? 0, n(c.paidPaisa) - n(st.claimsPaisa)),
    ];
  }

  /** `account` may be a list: one figure on a statement is often the sum of several accounts. */
  async entries(tenantId: string, f: { account?: string; from?: string; to?: string; line?: string; policyId?: string; claimId?: string; beforeSeq?: number; limit?: number }) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const where: Prisma.LedgerEntryWhereInput = { policyId: f.policyId, claimId: f.claimId, ...(f.beforeSeq ? { seq: { lt: f.beforeSeq } } : {}), ...(f.account || f.line ? { lines: { some: { ...(f.account ? { accountCode: { in: f.account.split(',') } } : {}), businessLine: f.line } } } : {}), ...(f.from || f.to ? { entryDate: { gte: f.from ? startOf(f.from) : undefined, lt: f.to ? endOf(f.to) : undefined } } : {}) };
      const rows = await tx.ledgerEntry.findMany({ where, include: { lines: { orderBy: { lineNo: 'asc' } } }, orderBy: { seq: 'desc' }, take: Math.min(f.limit ?? 50, 200) });
      return rows.map(({ txId: _t, lines, ...e }) => ({ ...e, lines: lines.map((l) => ({ lineNo: l.lineNo, account: l.accountCode, debitPaisa: Number(l.debitPaisa), creditPaisa: Number(l.creditPaisa), fund: l.fund, businessLine: l.businessLine, cohort: l.cohort })) }));
    });
  }
  async policyOf(tx: Tx, tenantId: string, id: string) {
    const p = await tx.policy.findFirst({ where: { id, tenantId }, select: { id: true } });
    if (!p) throw new NotFoundException('Policy not found');
  }
}
