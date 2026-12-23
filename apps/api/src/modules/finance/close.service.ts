import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { bpsOf, deferredCommission, endOf, entry, monthOf, shiftMonth, startOf, unearned, type PremiumLayer } from '@rokkhok/kernel';
import type { Prisma } from '@prisma/client';
import { createHash } from 'node:crypto';
import { AuditService, canonical } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { ACCOUNTS as A } from '../ledger/chart';
import { FingerprintService } from '../ledger/fingerprint.service';
import { LedgerService, type EntryKind, type LedgerLine } from '../ledger/ledger.service';
import { RecordsService } from '../ledger/records.service';
import { settingAt } from '../ledger/settings';
import { CessionService } from '../reinsurance/cession.service';
import { movements } from './accounts.service';
import { keyOf, move, resultOf, RESULT_ACCOUNTS, type Key, type Result } from './figures';

interface Target { account: string; key: Key; before: number; after: number }
export interface MonthFigures { month: string; targets: Target[]; lines: (Result & { line: string })[]; total: Result; reserves: { line: string; oursPaisa: number; minimumPaisa: number }[]; lastSeq: number; settings: { key: string; versionNo: number }[] }
type Note = { code: string; count?: number; paisa?: number; items?: string[] };
export interface MonthPlan { figures: MonthFigures; hash: string; blockers: Note[]; warnings: Note[] }

/**
 * Closing a month (ADR-019). One person prepares, another closes. The closing entries, the lock, the decision and the
 * seal are written in one transaction. After that the database refuses every entry dated in the month.
 */
@Injectable()
export class CloseService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly clock: ClockService, private readonly ledger: LedgerService, private readonly records: RecordsService, private readonly seals: FingerprintService, private readonly cessions: CessionService) {}

  /** The month that must be closed next, or null when the books are empty. */
  async nextMonth(tx: Tx, tenantId: string): Promise<string | null> {
    const closed = await this.ledger.closedTo(tx, tenantId);
    if (closed) return shiftMonth(closed, 1);
    const first = await tx.ledgerEntry.findFirst({ orderBy: { entryDate: 'asc' }, select: { entryDate: true } });
    return first ? monthOf(first.entryDate) : null;
  }

  async overview(tenantId: string) {
    const now = await this.clock.now(tenantId);
    return this.prisma.withTenant(tenantId, async (tx) => {
      const rows = await tx.accountingPeriod.findMany({ orderBy: { month: 'desc' }, take: 36 }), next = await this.nextMonth(tx, tenantId);
      const names = new Map((await tx.user.findMany({ where: { id: { in: rows.flatMap((r) => [r.preparedByUserId, r.closedByUserId ?? r.preparedByUserId]) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      return { today: now, currentMonth: monthOf(now), next, ready: next !== null && next < monthOf(now), periods: rows.map((r) => ({ ...r, preparedBy: names.get(r.preparedByUserId), closedBy: r.closedByUserId ? names.get(r.closedByUserId) : null })) };
    });
  }

  /** What closing would do. Nothing is saved except missing reinsurance shares, which the nightly run books anyway. */
  async preview(tenantId: string, month: string, cid: string): Promise<MonthPlan> {
    const now = await this.clock.now(tenantId);
    await this.cessions.run(tenantId, cid);
    return this.prisma.withTenant(tenantId, (tx) => this.plan(tx, tenantId, month, now));
  }

  async prepare(a: AuthContext, cid: string, month: string) {
    const tenantId = a.tenantId!, now = await this.clock.now(tenantId);
    await this.cessions.run(tenantId, cid);
    return this.prisma.withTenant(tenantId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId}))`;
      const p = await this.plan(tx, tenantId, month, now);
      if (p.blockers.length) throw new ConflictException({ message: 'This month cannot be closed yet', blockers: p.blockers });
      const data = { status: 'PREPARED', figures: p.figures as unknown as Prisma.InputJsonValue, figuresHash: p.hash, warnings: p.warnings as unknown as Prisma.InputJsonValue, preparedByUserId: a.userId, preparedAt: now, note: null, noteRunId: null };
      const r = await tx.accountingPeriod.upsert({ where: { tenantId_month: { tenantId, month } }, create: { tenantId, month, ...data }, update: data });
      await this.audit.record(tx, { tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'month.prepared', entityType: 'accounting_period', entityId: r.id, after: { month, hash: p.hash, result: p.figures.total.result }, correlationId: cid });
      return { ...r, ...p };
    });
  }

  /** The words next to the figures. Preparing the month again removes them, because they may no longer be true. */
  async note(a: AuthContext, cid: string, month: string, text: string) { return this.prisma.withTenant(a.tenantId!, (tx) => this.setNote(tx, a, cid, month, text)); }
  async setNote(tx: Tx, a: AuthContext, cid: string, month: string, text: string, from?: { runId: string; figuresHash: string }) {
    const n = await tx.accountingPeriod.updateMany({ where: { month, status: 'PREPARED', ...(from ? { figuresHash: from.figuresHash } : {}) }, data: { note: text, noteRunId: from?.runId ?? null } });
    if (!n.count) throw new ConflictException('This month is not waiting to be closed, or it was prepared again');
    await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'month.note_changed', entityType: 'accounting_period', entityId: month, after: { byAgent: !!from }, correlationId: cid });
    return { month, note: text };
  }

  async close(a: AuthContext, cid: string, month: string, note: string) {
    const tenantId = a.tenantId!, now = await this.clock.now(tenantId);
    return this.prisma.withTenant(tenantId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId}))`; // two people closing at once: the second one finds it closed
      const r = await tx.accountingPeriod.findUnique({ where: { tenantId_month: { tenantId, month } } });
      if (!r) throw new NotFoundException('Nobody has prepared this month yet');
      if (r.status === 'CLOSED') throw new ConflictException(`${month} is already closed`);
      if (r.preparedByUserId === a.userId) throw new ForbiddenException('The person who prepared the month cannot close it');
      const p = await this.plan(tx, tenantId, month, now);
      if (p.blockers.length) throw new ConflictException({ message: 'This month cannot be closed yet', blockers: p.blockers });
      if (p.hash !== r.figuresHash) throw new ConflictException('The books changed after the month was prepared. Please prepare it again');
      const d = await this.records.decide(tx, { tenantId, kind: 'MONTH_CLOSE', subjectType: 'accounting_period', subjectId: r.id, outcome: 'CLOSED', by: { type: 'PERSON', userId: a.userId, authority: 'FINANCE_CHECKER' }, at: now, reason: note });
      await this.post(tx, tenantId, month, p.figures, r.id, d.id, cid);
      const seal = await this.seals.sealIn(tx, tenantId, now), sealNo = seal.sealed ? seal.sealNo : (await this.seals.last(tx))?.sealNo ?? null;
      const u = await tx.accountingPeriod.update({ where: { id: r.id }, data: { status: 'CLOSED', closedByUserId: a.userId, closedAt: now, decisionId: d.id, sealNo, warnings: p.warnings as unknown as Prisma.InputJsonValue } });
      await this.audit.record(tx, { tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'month.closed', entityType: 'accounting_period', entityId: r.id, after: { month, hash: p.hash, sealNo, result: p.figures.total.result }, reason: note, correlationId: cid });
      return u;
    });
  }

  // ---- the calculation ----
  private async plan(tx: Tx, tenantId: string, month: string, now: Date): Promise<MonthPlan> {
    const next = await this.nextMonth(tx, tenantId), T = endOf(month), blockers: Note[] = [], warnings: Note[] = [];
    if (!next) throw new ConflictException('The books are empty: there is nothing to close');
    if (month < next) throw new ConflictException(`${month} is already closed or lies before the first entry`);
    if (month > next) blockers.push({ code: 'EARLIER_MONTH_OPEN', items: [next] });
    if (T > now) blockers.push({ code: 'MONTH_NOT_OVER' });
    const missing = await this.cessions.pending(tx, tenantId);
    if (missing) blockers.push({ code: 'REINSURANCE_MISSING', count: missing });
    const off = (await this.ledger.checksIn(tx)).filter((c) => !c.ok);
    if (off.length) blockers.push({ code: 'CHECKS_FAIL', count: off.length, items: off.map((c) => c.name) });

    const figures = await this.figures(tx, tenantId, month);
    const lines = await tx.bankLine.aggregate({ where: { status: 'OPEN', bookedAt: { lt: T } }, _count: true });
    if (lines._count) warnings.push({ code: 'BANK_LINES_OPEN', count: lines._count });
    if (!(await tx.bankStatement.count({ where: { toDate: { gte: new Date(T.getTime() - 86400000) } } }))) warnings.push({ code: 'NO_BANK_STATEMENT' });
    const suspense = -(await this.balanceOf(tx, A.BANK_UNMATCHED, T));
    if (suspense) warnings.push({ code: 'SUSPENSE_NOT_EMPTY', paisa: Math.abs(suspense) });
    const journals = await tx.journalRequest.count({ where: { status: 'PROPOSED', forDate: { lt: T } } });
    if (journals) warnings.push({ code: 'JOURNALS_WAITING', count: journals });
    const low = figures.reserves.filter((r) => r.oursPaisa < r.minimumPaisa);
    if (low.length) warnings.push({ code: 'BELOW_DRAFT_MINIMUM', paisa: low.reduce((s, r) => s + r.minimumPaisa - r.oursPaisa, 0), items: low.map((r) => r.line) });
    if (figures.lines.some((l) => l.line === 'LIFE')) warnings.push({ code: 'NO_LIFE_RESERVE' });
    warnings.push({ code: 'UNREPORTED_IS_PLACEHOLDER' });
    return { figures, hash: createHash('sha256').update(canonical(figures)).digest('hex'), blockers, warnings };
  }

  private async balanceOf(tx: Tx, code: string, T: Date) { return -(await movements(tx, null, T, true)).filter((m) => m.code === code).reduce((s, m) => s + m.amount, 0); }

  /** Everything is calculated from entries dated before the end of the month and from what was known then. */
  private async figures(tx: Tx, tenantId: string, month: string): Promise<MonthFigures> {
    const T = endOf(month), at = new Date(T.getTime() - 1);
    const want = { [A.UNEARNED_PREMIUM]: new Map<string, number>(), [A.DEFERRED_COMMISSION]: new Map<string, number>(), [A.RI_UNEARNED]: new Map<string, number>(), [A.RI_DEFERRED_COMMISSION]: new Map<string, number>(), [A.UNREPORTED_CLAIMS]: new Map<string, number>(), [A.RI_UNREPORTED]: new Map<string, number>() };
    const keys = new Map<string, Key>();
    const add = (code: keyof typeof want, k: Key, v: number) => { const id = keyOf(k); keys.set(id, k); want[code].set(id, (want[code].get(id) ?? 0) + v); };

    // Policies with cover left at the end of the month, as they were known then.
    const live = await tx.$queryRaw<{ id: string; startsAt: Date; endsAt: Date; line: string; fund: string; cohort: number }[]>`
      SELECT v.policy_id AS id, v.starts_at AS "startsAt", v.ends_at AS "endsAt", p.line::text AS line, v.fund, v.cohort
      FROM (SELECT DISTINCT ON (policy_id) * FROM policy_version WHERE recorded_at < ${T} ORDER BY policy_id, version_no DESC) v JOIN policy p ON p.id = v.policy_id
      WHERE v.status = 'IN_FORCE' AND v.starts_at IS NOT NULL AND v.ends_at > ${T} AND p.line <> 'LIFE'`;
    if (live.length) {
      const ids = live.map((p) => p.id);
      const layers = await tx.$queryRaw<{ policyId: string; from: Date; v: bigint }[]>`SELECT e.policy_id AS "policyId", e.entry_date AS "from", sum(l.credit_paisa - l.debit_paisa)::bigint AS v FROM ledger_line l JOIN ledger_entry e ON e.id = l.entry_id WHERE l.account_code = ${A.PREMIUM} AND e.policy_id = ANY(${ids}::uuid[]) AND e.entry_date < ${T} GROUP BY e.id, e.policy_id, e.entry_date`;
      const com = await tx.$queryRaw<{ policyId: string; c: bigint; base: bigint }[]>`SELECT e.policy_id AS "policyId", sum(l.debit_paisa - l.credit_paisa)::bigint AS c, sum(CASE WHEN a.kind = 'COMMISSION' THEN a.base_paisa ELSE -a.base_paisa END)::bigint AS base FROM ledger_line l JOIN ledger_entry e ON e.id = l.entry_id JOIN commission_accrual a ON a.id = e.source_id AND e.source_type = 'commission_accrual' WHERE l.account_code = ${A.COMMISSION_EXPENSE} AND e.policy_id = ANY(${ids}::uuid[]) AND e.entry_date < ${T} GROUP BY e.policy_id`;
      const ced = await tx.$queryRaw<{ policyId: string; from: Date; p: bigint; c: bigint }[]>`SELECT policy_id AS "policyId", entry_date AS "from", sum(premium_paisa)::bigint AS p, sum(commission_paisa)::bigint AS c FROM ri_cession WHERE policy_id = ANY(${ids}::uuid[]) AND entry_date < ${T} GROUP BY gross_entry_id, policy_id, entry_date`;
      const by = <X extends { policyId: string }>(rows: X[]) => { const m = new Map<string, X[]>(); for (const r of rows) m.set(r.policyId, [...(m.get(r.policyId) ?? []), r]); return m; };
      const [L, C, R] = [by(layers), by(com), by(ced)];
      for (const p of live) {
        const k = { line: p.line, fund: p.fund, cohort: p.cohort }, cover = { startsAt: p.startsAt, endsAt: p.endsAt, ended: false };
        const mine: PremiumLayer[] = (L.get(p.id) ?? []).map((l) => ({ amount: Number(l.v), from: l.from })), left = unearned(mine, cover, T), written = mine.reduce((s, l) => s + l.amount, 0);
        add(A.UNEARNED_PREMIUM, k, left);
        const c = C.get(p.id)?.[0]; if (c) add(A.DEFERRED_COMMISSION, k, deferredCommission({ commission: Number(c.c), base: Number(c.base), earned: written - left }));
        const r = R.get(p.id) ?? [];
        add(A.RI_UNEARNED, k, unearned(r.map((x) => ({ amount: Number(x.p), from: x.from })), cover, T)); add(A.RI_DEFERRED_COMMISSION, k, unearned(r.map((x) => ({ amount: Number(x.c), from: x.from })), cover, T));
      }
    }

    // Balances today, and the last twelve months of written and earned premium for the reserves.
    const all = await movements(tx, null, T, true), year = await movements(tx, startOf(shiftMonth(month, -11)), T);
    const bal = (code: string, id: string) => all.filter((m) => m.code === code && keyOf(m) === id).reduce((s, m) => s + m.amount, 0);
    for (const m of all) if (m.code in want || (m.code === A.PREMIUM && m.line !== 'LIFE')) keys.set(keyOf(m), { line: m.line, fund: m.fund, cohort: m.cohort });
    const pct = await settingAt(tx, tenantId, 'UNREPORTED_CLAIMS', at), min = await settingAt(tx, tenantId, 'MINIMUM_RESERVE', at), treaty = await settingAt(tx, tenantId, 'TREATY', at);
    for (const [id, k] of keys) {
      // Climate has no unreported claims: the measurement tells us about every one of them at once.
      if (k.line !== 'HEALTH' && k.line !== 'MOTOR') continue;
      const earned12 = year.filter((m) => keyOf(m) === id && (m.code === A.PREMIUM || m.code === A.UNEARNED_CHANGE)).reduce((s, m) => s + m.amount, 0) - ((want[A.UNEARNED_PREMIUM].get(id) ?? 0) - bal(A.UNEARNED_PREMIUM, id));
      const u = bpsOf(Math.max(0, earned12), pct?.value[k.line] ?? 0);
      add(A.UNREPORTED_CLAIMS, k, u); add(A.RI_UNREPORTED, k, bpsOf(u, treaty?.value.lines[k.line] ?? 0));
    }

    const targets: Target[] = [];
    const ASSETS: string[] = [A.DEFERRED_COMMISSION, A.RI_UNEARNED, A.RI_UNREPORTED];
    for (const [account, m] of Object.entries(want)) for (const [id, k] of [...keys].sort((x, y) => x[0].localeCompare(y[0]))) {
      const before = (ASSETS.includes(account) ? -1 : 1) * bal(account, id) || 0, after = m.get(id) ?? 0;
      if (before !== 0 || after !== 0) targets.push({ account, key: k, before, after });
    }

    const mov = new Map<string, Map<string, number>>(), put = (line: string, code: string, v: number) => { const m = mov.get(line) ?? new Map<string, number>(); m.set(code, (m.get(code) ?? 0) + v); mov.set(line, m); };
    for (const m of await movements(tx, startOf(month), T)) put(m.line, m.code, m.amount);
    for (const l of this.closingLines(targets).flatMap((c) => c.lines)) put(l.businessLine!, l.account, l.credit - l.debit);
    const lines = [...mov.keys()].sort().filter((l) => RESULT_ACCOUNTS.some((c) => mov.get(l)!.get(c))).map((line) => ({ line, ...resultOf(mov.get(line)!) }));
    const sum = new Map<string, number>(); for (const m of mov.values()) for (const [c, v] of m) sum.set(c, (sum.get(c) ?? 0) + v);
    const of = (line: string, code: string) => targets.filter((t) => t.account === code && t.key.line === line).reduce((s, t) => s + t.after, 0);
    const reserves = (['HEALTH', 'MOTOR'] as const).filter((l) => year.some((m) => m.line === l && m.code === A.PREMIUM)).map((line) => ({ line, oursPaisa: of(line, A.UNEARNED_PREMIUM), minimumPaisa: bpsOf(Math.max(0, year.filter((m) => m.line === line && m.code === A.PREMIUM).reduce((s, m) => s + m.amount, 0)), min?.value[line] ?? 0) }));
    const last = await tx.ledgerEntry.findFirst({ where: { entryDate: { lt: T } }, orderBy: { seq: 'desc' }, select: { seq: true } });
    return { month, targets, lines, total: resultOf(sum), reserves, lastSeq: last?.seq ?? 0, settings: [['UNREPORTED_CLAIMS', pct], ['MINIMUM_RESERVE', min], ['TREATY', treaty]].flatMap(([key, s]) => (s ? [{ key: key as string, versionNo: (s as { versionNo: number }).versionNo }] : [])) };
  }

  /** The entries that bring each month-end balance to its target. */
  private closingLines(targets: Target[]): { kind: EntryKind; description: string; lines: LedgerLine[] }[] {
    const of = (code: string, dr: string, cr: string) => targets.filter((t) => t.account === code).flatMap((t) => move(dr, cr, t.after - t.before, t.key));
    return [
      { kind: 'MONTH_END_PREMIUM', description: 'Premium for cover still to come', lines: of(A.UNEARNED_PREMIUM, A.UNEARNED_CHANGE, A.UNEARNED_PREMIUM) },
      { kind: 'MONTH_END_COMMISSION', description: 'Commission for cover still to come', lines: of(A.DEFERRED_COMMISSION, A.DEFERRED_COMMISSION, A.DEFERRED_COMMISSION_CHANGE) },
      { kind: 'MONTH_END_REINSURANCE', description: 'Reinsurers’ part of cover still to come', lines: [...of(A.RI_UNEARNED, A.RI_UNEARNED, A.CEDED_UNEARNED_CHANGE), ...of(A.RI_DEFERRED_COMMISSION, A.RI_COMMISSION_CHANGE, A.RI_DEFERRED_COMMISSION)] },
      { kind: 'MONTH_END_UNREPORTED', description: 'Claims that have happened but are not yet reported (placeholder percentage)', lines: [...of(A.UNREPORTED_CLAIMS, A.UNREPORTED_CHANGE, A.UNREPORTED_CLAIMS), ...of(A.RI_UNREPORTED, A.RI_UNREPORTED, A.RI_UNREPORTED_CHANGE)] },
    ];
  }

  private async post(tx: Tx, tenantId: string, month: string, f: MonthFigures, periodId: string, decisionId: string, cid: string) {
    const base = { tenantId, at: new Date(endOf(month).getTime() - 1), source: { type: 'accounting_period', id: periodId }, businessLine: 'COMPANY', decisionId, correlationId: cid };
    for (const c of this.closingLines(f.targets)) if (c.lines.length) await this.ledger.post(tx, { ...base, kind: c.kind, description: `${month}: ${c.description}`, lines: entry(...c.lines) });
    if (!month.endsWith('-12')) return;
    // The year's result moves to equity, so every income and expense account starts the new year at zero.
    const open = (await movements(tx, null, endOf(month), true)).filter((m) => RESULT_ACCOUNTS.includes(m.code) && m.amount !== 0);
    const lines = open.flatMap((m) => move(m.code, A.RETAINED, m.amount, m));
    if (lines.length) await this.ledger.post(tx, { ...base, kind: 'YEAR_END', description: `${month.slice(0, 4)}: result of the year carried forward`, lines: entry(...lines) });
  }
}
