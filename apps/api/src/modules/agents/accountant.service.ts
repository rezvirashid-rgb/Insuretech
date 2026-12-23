import { ConflictException, Injectable } from '@nestjs/common';
import { shiftMonth } from '@rokkhok/kernel';
import type { AuthContext } from '../../platform/http/auth-context';
import { ClockService } from '../../platform/clock/clock.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { taka } from '../billing/helpers';
import { cashEntries } from '../finance/cash';
import { CloseService, type MonthFigures } from '../finance/close.service';
import { NoteWriter } from './note-writer.service';
import { AgentRuntime } from './runtime.service';
import { bankRequest, verifyBankLine, type BankCandidate, type BankReading } from './skills/bank-line';
import type { Fact } from './skills/note';

const AGENT = 'close_accountant', DAY = 86400000, WINDOW = 45, MAX_LINES = 25, MAX_ENTRIES = 40;
/** What a run keeps, so the challenger can look at the same question later. */
export interface BankRun { reading: BankReading; candidates: BankCandidate[] }
const dayText = (d: Date) => d.toISOString().slice(0, 10);

/** Agent 11. Reads unclear bank lines and explains the month. It proposes; a person approves. It is never one of the two signatures. */
@Injectable()
export class AccountantService {
  constructor(private readonly prisma: PrismaService, private readonly runtime: AgentRuntime, private readonly clock: ClockService, private readonly notes: NoteWriter, private readonly closing: CloseService) {}

  async readBank(a: AuthContext, cid: string) {
    const tenantId = a.tenantId!, now = await this.clock.now(tenantId);
    const { lines, cash } = await this.prisma.withTenant(tenantId, async (tx) => {
      const waiting = await tx.agentAction.findMany({ where: { tool: 'match_bank_line', status: 'PENDING_APPROVAL' }, select: { subjectId: true } });
      const lines = await tx.bankLine.findMany({ where: { status: 'OPEN', breakCode: 'NOT_IN_BOOKS', id: { notIn: waiting.map((w) => w.subjectId!) } }, orderBy: { bookedAt: 'desc' }, take: MAX_LINES });
      return { lines, cash: lines.length ? await cashEntries(tx, undefined, true) : [] };
    });
    const out: { lineId: string; verdict: BankReading['verdict'] | 'BLOCKED'; why: string | null; actionId?: string; status?: string }[] = [];
    for (const l of lines) {
      const amountPaisa = Number(l.amountPaisa), text = { reference: l.reference, description: l.description, amountPaisa };
      const candidates: BankCandidate[] = cash.filter((c) => Math.sign(c.amountPaisa) === Math.sign(amountPaisa) && Math.abs(c.amountPaisa) <= Math.abs(amountPaisa) && Math.abs(c.at.getTime() - l.bookedAt.getTime()) <= WINDOW * DAY).slice(-MAX_ENTRIES).map((c) => ({ id: c.id, date: dayText(c.at), reference: c.reference, policyNumber: c.policyNumber, amountPaisa: c.amountPaisa }));
      const subject = { type: 'bank_line', id: l.id };
      const { runId, value } = await this.runtime.think<Parameters<typeof verifyBankLine>[0], BankRun>({ agentCode: AGENT, tenantId, userId: a.userId, subject, cid }, bankRequest(text, candidates), (f) => { const reading = verifyBankLine(f, text, candidates); return { value: { reading, candidates }, confidence: reading.confidence }; });
      const r = value.reading;
      if (r.verdict !== 'MATCH') { out.push({ lineId: l.id, verdict: r.verdict, why: r.why }); continue; }
      const seqs = r.entryIds.map((id) => cash.find((c) => c.id === id)!.seq);
      const act = await this.prisma.withTenant(tenantId, (tx) => this.runtime.act(tx, { tenantId, agentCode: AGENT, runId, tool: 'match_bank_line', input: { entryIds: r.entryIds, entries: seqs, evidence: r.evidence, line: `${dayText(l.bookedAt)} ${taka(amountPaisa)}` }, amountPaisa: Math.abs(amountPaisa), subject, cid, now }));
      out.push({ lineId: l.id, verdict: act.status === 'BLOCKED' ? 'BLOCKED' : 'MATCH', why: act.blockReason ?? null, actionId: act.actionId, status: act.status });
    }
    return { read: lines.length, proposed: out.filter((o) => o.status === 'PENDING_APPROVAL').length, lines: out };
  }

  /** Explains a prepared month in plain words. The closer reads it next to the figures. */
  async monthNote(a: AuthContext, cid: string, month: string) {
    const tenantId = a.tenantId!;
    const { row, before, reasons } = await this.prisma.withTenant(tenantId, async (tx) => ({
      row: await tx.accountingPeriod.findUnique({ where: { tenantId_month: { tenantId, month } } }),
      before: await tx.accountingPeriod.findUnique({ where: { tenantId_month: { tenantId, month: shiftMonth(month, -1) } } }),
      reasons: (await tx.journalRequest.findMany({ where: { status: 'POSTED' }, orderBy: { forDate: 'desc' }, take: 10 })).map((j) => j.reason),
    }));
    if (row?.status !== 'PREPARED') throw new ConflictException('Prepare the month first; a closed month keeps its note');
    const f = row.figures as unknown as MonthFigures, t = f.total, p = (before?.figures as unknown as MonthFigures | undefined)?.total;
    const vs = (now: number, then?: number) => (then === undefined ? undefined : now === then ? 'the same as the month before' : now > then ? 'higher than the month before' : 'lower than the month before');
    const warn = (row.warnings ?? []) as unknown as { code: string; count?: number }[], count = (code: string) => warn.find((w) => w.code === code)?.count ?? 0;
    const facts: Fact[] = [
      { key: 'result', label: t.result < 0 ? 'Loss from insurance' : 'Profit from insurance', value: taka(Math.abs(t.result)), hint: vs(t.result, p?.result) },
      { key: 'earned', label: 'Premium earned', value: taka(t.earned), hint: vs(t.earned, p?.earned) },
      { key: 'claims', label: 'Claims after the reinsurers’ part', value: taka(t.netClaims), hint: vs(t.netClaims, p?.netClaims) },
      { key: 'written', label: 'Premium sold', value: taka(t.written), hint: vs(t.written, p?.written) },
      { key: 'costs', label: 'Office costs', value: taka(t.costs), hint: t.costs ? undefined : 'nobody has booked any yet' },
      ...(count('BANK_LINES_OPEN') ? [{ key: 'bankOpen', label: 'Bank lines nobody has explained yet', value: String(count('BANK_LINES_OPEN')) }] : []),
      ...(count('JOURNALS_WAITING') ? [{ key: 'journals', label: 'Journals that still wait for a signature', value: String(count('JOURNALS_WAITING')) }] : []),
    ];
    return this.notes.write(a, cid, { agentCode: AGENT, subject: { type: 'accounting_period', id: row.id }, purpose: 'MONTH', about: 'the month', must: ['result', 'earned', 'claims', ...facts.filter((x) => ['bankOpen', 'journals'].includes(x.key)).map((x) => x.key)], facts, background: reasons.join('\n') },
      (tx, text, runId) => this.closing.setNote(tx, a, cid, month, text, { runId, figuresHash: row.figuresHash }));
  }
}
