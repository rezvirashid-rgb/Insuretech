import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { AuthContext } from '../../platform/http/auth-context';
import { ClockService } from '../../platform/clock/clock.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { taka } from '../billing/helpers';
import type { FindingCode } from '../compliance/checks.service';
import { ReturnsService, type ReturnLine } from '../compliance/returns.service';
import { NoteWriter } from './note-writer.service';
import { AgentRuntime } from './runtime.service';
import { circularRequest, verifyCircular, type CircularReading } from './skills/circular';
import type { Fact } from './skills/note';

const AGENT = 'compliance_watcher', MAX = 10;
const ABOUT: Record<FindingCode, string> = {
  SELLER_LICENCE_EXPIRED: 'A seller’s licence has ended and the seller is still active. New sales by this seller must stop until it is renewed', SELLER_LICENCE_ENDING: 'A seller’s licence ends soon. Ask for the renewed licence now',
  AGENT_LICENCE_ENDING: 'The licence card of an AI worker ends soon. An executive must renew it or the worker stops', CLAIM_LATE: 'A claim has waited longer than our own deadline', COMPLAINT_LATE: 'A complaint has waited longer than our own deadline',
  MONTH_NOT_CLOSED: 'A month should have been closed by now. Returns and statements wait for it', RETURN_NOT_FILED: 'The return for a closed quarter has not been filed', REINSURER_NOT_SETTLED: 'A reinsurer’s statement has not been settled',
  SEAL_BROKEN: 'A nightly seal no longer matches the books. Tell an executive at once and change nothing', BOOKS_DISAGREE: 'A control check shows that the books and the daily work differ', EXPENSES_OVER_LIMIT: 'Our costs are above the limit that was set',
};
const LABEL: Record<string, string> = { name: 'Name or licence', on: 'Date', claim: 'Claim', due: 'It was due on', category: 'Subject', month: 'Oldest open month', count: 'Months waiting', quarter: 'Quarter', reinsurer: 'Reinsurer', seal: 'Seal', check: 'Check', books: 'In the books', operations: 'In the daily work', usedBps: 'Costs compared with premium', limitBps: 'The limit' };
const show = (k: string, v: unknown) => (k === 'books' || k === 'operations' ? taka(Number(v)) : k.endsWith('Bps') ? `${Number(v) / 100}%` : String(v));

/** Agent 14. Fixed rules decide what is wrong; this agent only explains, reads circulars and drafts notes. It never files. */
@Injectable()
export class WatcherService {
  constructor(private readonly prisma: PrismaService, private readonly runtime: AgentRuntime, private readonly clock: ClockService, private readonly notes: NoteWriter, private readonly returns: ReturnsService) {}

  async explain(a: AuthContext, cid: string) {
    const rows = await this.prisma.withTenant(a.tenantId!, (tx) => tx.complianceFinding.findMany({ where: { resolvedAt: null, explanation: null }, orderBy: [{ severity: 'asc' }, { firstSeenAt: 'asc' }], take: MAX }));
    let explained = 0;
    for (const r of rows) {
      const facts: Fact[] = Object.entries(r.detail as Record<string, unknown>).map(([k, v]) => ({ key: k, label: LABEL[k] ?? k, value: show(k, v) }));
      const out = await this.notes.write(a, cid, { agentCode: AGENT, subject: { type: 'compliance_finding', id: r.id }, purpose: 'FINDING', about: ABOUT[r.code as FindingCode] ?? 'A check found a problem', must: facts.map((f) => f.key), facts }, (tx, text, runId) => tx.complianceFinding.updateMany({ where: { id: r.id, resolvedAt: null }, data: { explanation: text, runId } }));
      if (out.status === 'BLOCKED') return { status: 'BLOCKED', blockReason: out.blockReason, explained };
      explained++;
    }
    return { status: 'DONE', explained };
  }

  /** The document itself is not kept: only its fingerprint and the sentences quoted as duties. */
  async readCircular(a: AuthContext, cid: string, b: { title: string; text: string }) {
    const tenantId = a.tenantId!, now = await this.clock.now(tenantId), subject = { type: 'circular', id: tenantId };
    const { runId, value } = await this.runtime.think<Parameters<typeof verifyCircular>[0], CircularReading>({ agentCode: AGENT, tenantId, userId: a.userId, subject, cid }, circularRequest(b.text), (f) => { const r = verifyCircular(f, b.text); return { value: r, confidence: r.warnings.length ? 0.5 : 0.9 }; });
    return this.prisma.withTenant(tenantId, async (tx) => {
      const act = await this.runtime.act(tx, { tenantId, agentCode: AGENT, runId, tool: 'list_duties', input: { title: b.title, ...value }, subject, cid, now });
      return act.status === 'DRAFTED' ? { status: 'DRAFTED', title: b.title, ...value } : { status: 'BLOCKED', blockReason: act.blockReason };
    });
  }
  async circulars(tenantId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => (await tx.agentAction.findMany({ where: { tool: 'list_duties', status: 'DRAFTED' }, orderBy: { createdAt: 'desc' }, take: 20 })).map((x) => ({ id: x.id, at: x.createdAt, ...(x.input as unknown as CircularReading & { title: string }) })));
  }

  async returnNotes(a: AuthContext, cid: string, id: string) {
    const r = (await this.returns.list(a.tenantId!)).returns.find((x) => x.id === id);
    if (!r) throw new NotFoundException('Return not found');
    if (r.status !== 'DRAFT') throw new ConflictException(`This return is ${r.status}`);
    const lines = r.lines as unknown as ReturnLine[], facts: Fact[] = lines.map((l) => ({ key: l.code, label: l.label, value: taka(l.paisa), hint: l.paisa < 0 ? 'below zero' : l.paisa === 0 ? 'nothing in this quarter' : undefined }));
    const big = [...lines].sort((x, y) => Math.abs(y.paisa) - Math.abs(x.paisa)).slice(0, 3).map((l) => l.code);
    return this.notes.write(a, cid, { agentCode: AGENT, subject: { type: 'regulator_return', id }, purpose: 'RETURN', about: 'the quarterly return', must: big, facts }, (tx, text, runId) => this.returns.notesIn(tx, a, cid, id, text, runId));
  }
}
