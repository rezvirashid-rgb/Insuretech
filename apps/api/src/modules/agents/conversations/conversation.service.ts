import { ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import type { Conversation, ConversationMessage } from '@prisma/client';
import type { Role } from '@rokkhok/shared';
import { SmsPort } from '../../../adapters/sms/sms.port';
import { AuditService } from '../../../platform/audit/audit.service';
import { ClockService } from '../../../platform/clock/clock.service';
import { env } from '../../../platform/env';
import type { AuthContext } from '../../../platform/http/auth-context';
import { PrismaService, type Tx } from '../../../platform/prisma/prisma.service';
import { dhakaDate } from '../../billing/helpers';
import { AgentRuntime, maskIdentifiers } from '../runtime.service';
import { turnRequest, verifyTurn, type Known, type Turn, type TurnContext } from '../skills/turn';
import { AdviserDesk } from './adviser.desk';
import { ConciergeDesk } from './concierge.desk';
import { Desk, L, type StepContext } from './desk';
import { PartnerDesk } from './partner.desk';
import { append } from './store';

const MAX_STEPS = 3;
/** Who may talk to each agent, and whose inbox it belongs to when a person must answer. */
export const TALK: Record<string, { who: Role[] | null; staff: Role[] }> = {
  adviser: { who: null, staff: ['PRODUCT_MANAGER', 'INSURER_ADMIN'] },
  claim_concierge: { who: ['CUSTOMER'], staff: ['CLAIMS_OFFICER', 'CLAIMS_MANAGER'] },
  partner_desk: { who: ['HOSPITAL_DESK', 'GARAGE_USER'], staff: ['CLAIMS_OFFICER', 'CLAIMS_MANAGER'] },
};
interface State { known: Known; asked: string[]; memo: Record<string, unknown>; unclear?: number; lang?: 'en' | 'bn' }
const EMPTY: State = { known: {}, asked: [], memo: {} };
type Full = Conversation & { messages: ConversationMessage[] };

/**
 * One loop for every agent that talks (ADR-017). The model reads the latest message and names the next step; our code
 * does the step, words the reply and asks again until the message is answered. Every step goes through think() and
 * every tool through act(), so stopping an agent stops it in the middle of a conversation, and a person takes over.
 */
@Injectable()
export class ConversationService {
  private readonly desks: Map<string, Desk>;
  constructor(private readonly prisma: PrismaService, private readonly runtime: AgentRuntime, private readonly clock: ClockService, private readonly audit: AuditService, private readonly sms: SmsPort, adviser: AdviserDesk, concierge: ConciergeDesk, partner: PartnerDesk) {
    this.desks = new Map([adviser, concierge, partner].map((d: Desk) => [d.spec.code, d]));
  }

  // ------------ the person's side ------------
  async start(a: AuthContext, cid: string, b: { agent: string; message: string; insurer?: string }) {
    const desk = this.desks.get(b.agent), rule = TALK[b.agent];
    if (!desk || !rule) throw new NotFoundException('No such helper');
    if (rule.who && !a.roles.some((r) => rule.who!.includes(r))) throw new ForbiddenException('This helper is not for your role');
    const c = await this.prisma.withSystem('start conversation', async (tx) => {
      const tenantId = await this.insurerFor(tx, a, b.agent, b.insurer);
      return tx.conversation.create({ data: { tenantId, agentCode: b.agent, userId: a.userId, orgId: a.orgId } });
    });
    return this.say(a, cid, c.id, b.message);
  }
  /** One conversation belongs to one insurer, so nothing of another insurer can ever appear in it. */
  private async insurerFor(tx: Tx, a: AuthContext, agent: string, code?: string) {
    if (agent === 'claim_concierge' && !code) {
      const party = await tx.party.findUnique({ where: { userId: a.userId } });
      const newest = party && (await tx.policy.findFirst({ where: { partyId: party.id, startsAt: { not: null } }, orderBy: { startsAt: 'desc' }, select: { tenantId: true } }));
      if (newest) return newest.tenantId;
    }
    const t = await tx.tenant.findUnique({ where: { code: code ?? env().HOUSE_INSURER } });
    if (!t) throw new NotFoundException('Insurer not found');
    return t.id;
  }
  private async mine(tx: Tx, a: AuthContext, id: string): Promise<Full> {
    const c = await tx.conversation.findFirst({ where: { id, userId: a.userId, orgId: a.orgId }, include: { messages: { orderBy: { seq: 'asc' } } } });
    if (!c) throw new NotFoundException('Conversation not found');
    return c;
  }
  async list(a: AuthContext) {
    return this.prisma.withSystem('my conversations', async (tx) => (await tx.conversation.findMany({ where: { userId: a.userId, orgId: a.orgId }, include: { messages: { orderBy: { seq: 'asc' } } }, orderBy: { updatedAt: 'desc' }, take: 30 })).map((c) => this.view(c)));
  }
  async one(a: AuthContext, id: string) { return this.prisma.withSystem('my conversation', async (tx) => this.view(await this.mine(tx, a, id))); }
  async askPerson(a: AuthContext, cid: string, id: string) {
    return this.prisma.withSystem('ask a person', async (tx) => {
      const c = await this.mine(tx, a, id);
      await this.handOver(tx, c, 'The person asked for a human', cid);
      return this.view(await this.mine(tx, a, id));
    });
  }

  async say(a: AuthContext, cid: string, id: string, text: string) {
    const c = await this.prisma.withSystem('new message', async (tx) => {
      const x = await this.mine(tx, a, id);
      await append(tx, x, { author: 'USER', authorUserId: a.userId }, text);
      // A person has this conversation: the message waits for them and no AI reads it.
      if (x.status !== 'OPEN') await tx.conversation.update({ where: { id }, data: { status: 'WAITING_PERSON' } });
      return x;
    });
    if (c.status === 'OPEN') await this.answer(a, cid, c, text);
    return this.one(a, id);
  }

  // ------------ the loop ------------
  private async answer(a: AuthContext, cid: string, c: Full, text: string) {
    const desk = this.desks.get(c.agentCode)!, now = await this.clock.now(c.tenantId);
    const last = [...c.messages].reverse().find((m) => m.author === 'AGENT' && (m.data as { state?: State }).state);
    const state: State = { ...EMPTY, ...((last?.data as { state?: State } | undefined)?.state ?? {}) };
    let known: Known = { ...state.known }, memo = { ...state.memo }, asked = state.asked, unclear = state.unclear ?? 0, lang: 'en' | 'bn' = state.lang ?? 'en';
    const done: string[] = [], said: string[] = []; let data: Record<string, unknown> = {}, handoff = false, runId: string | null = null;
    const subject = { type: 'conversation', id: c.id };
    const ctx = (): StepContext => ({
      user: a, tenantId: c.tenantId, now, cid, lang, conversationId: c.id, known, memo,
      tx: (fn) => this.prisma.withTenant(c.tenantId, fn),
      use: async (tool, input, o = {}) => {
        const r = await this.prisma.withTenant(c.tenantId, (tx) => this.runtime.act(tx, { tenantId: c.tenantId, agentCode: c.agentCode, runId: runId!, tool, input, amountPaisa: o.amountPaisa, subject: o.subject ?? subject, cid, now }));
        for (const m of r.sms ?? []) await this.sms.send(m);
        return r;
      },
    });
    try {
      const options = await desk.options(ctx());
      const fields = desk.spec.fields.map((f) => (options[f.key] ? { ...f, options: options[f.key] } : f));
      for (let i = 0; i < MAX_STEPS; i++) {
        const turn: TurnContext = { steps: desk.spec.steps, fields, known, asked: i === 0 ? asked : [], done, today: dhakaDate(now) };
        const r: { runId: string; value: Turn } = await this.runtime.think({ agentCode: c.agentCode, tenantId: c.tenantId, userId: a.userId, subject, cid }, turnRequest(text, turn), (f) => { const v = verifyTurn(f, maskIdentifiers(text), turn); return { value: v, confidence: v.confidence }; });
        runId = r.runId; const v = r.value, t = L(v.language);
        // "35" or "CLM-1" has no language of its own, so the conversation keeps the one it had.
        if (i === 0) lang = /[ঀ-৿]/.test(text) ? 'bn' : /[a-z]{3}/i.test(text) ? v.language : lang;
        if (v.step === 'FINISH') break;
        if (v.step === 'ASK_PERSON') { said.push(t('Of course. One of our people will answer you here.', 'অবশ্যই। আমাদের একজন কর্মী এখানেই উত্তর দেবেন।')); handoff = true; break; }
        if (v.step === 'UNCLEAR') {
          if (said.length) break;
          // Twice in a row without understanding is enough: stop guessing.
          if (++unclear >= 2) { said.push(L(lang)('I am sorry, I still do not understand. One of our people will answer you here.', 'দুঃখিত, আমি এখনও বুঝতে পারিনি। আমাদের একজন কর্মী এখানেই উত্তর দেবেন।')); handoff = true; } else said.push(L(lang)(desk.help.en, desk.help.bn));
          break;
        }
        unclear = 0; if (i === 0) known = { ...known, ...v.fields };
        const out = await desk.handle(v.step, ctx());
        said.push(out.say); data = { ...data, ...out.data }; memo = { ...memo, ...out.memo }; asked = out.asked ?? []; handoff ||= !!out.handoff; done.push(v.step);
        for (const k of out.forget ?? []) delete known[k];
        if (out.stop) break;
      }
    } catch (e) {
      // Stopped, out of budget or no answer from the model: what was already done is still told, and a person continues.
      if (!(e instanceof HttpException)) throw e;
      handoff = true;
    }
    await this.prisma.withTenant(c.tenantId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM conversation WHERE id = ${c.id}::uuid FOR UPDATE`;
      const live = await tx.conversation.findUniqueOrThrow({ where: { id: c.id } });
      // If a person stepped in meanwhile, the AI's words are dropped, unless it has already done something they must know about.
      if (runId && said.length && (live.status === 'OPEN' || done.length)) await append(tx, c, { author: 'AGENT', runId }, said.join('\n\n'), { ...data, state: { known, asked, memo, unclear, lang } satisfies State });
      if (handoff && live.status === 'OPEN') await this.handOver(tx, c, 'The AI helper passed this on', cid);
      else await tx.conversation.update({ where: { id: c.id }, data: { updatedAt: new Date() } });
    });
  }
  private async handOver(tx: Tx, c: Conversation, reason: string, cid: string) {
    await tx.conversation.update({ where: { id: c.id }, data: { status: 'WAITING_PERSON' } });
    await this.audit.record(tx, { tenantId: c.tenantId, action: 'conversation.waiting_for_person', entityType: 'conversation', entityId: c.id, reason, after: { agent: c.agentCode }, correlationId: cid });
  }

  // ------------ staff inbox ------------
  private codes(a: AuthContext) { return Object.entries(TALK).filter(([, r]) => a.roles.some((x) => r.staff.includes(x))).map(([k]) => k); }
  async inbox(a: AuthContext) {
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const rows = await tx.conversation.findMany({ where: { agentCode: { in: this.codes(a) } }, include: { messages: { orderBy: { seq: 'asc' } } }, orderBy: { updatedAt: 'desc' }, take: 100 });
      const names = new Map((await tx.user.findMany({ where: { id: { in: rows.map((r) => r.userId) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      const rank = { WAITING_PERSON: 0, OPEN: 1, ANSWERED: 2 } as Record<string, number>;
      return rows.map((r) => ({ ...this.view(r), person: names.get(r.userId) ?? null })).sort((x, y) => rank[x.status] - rank[y.status]);
    });
  }
  private async staffOne(tx: Tx, a: AuthContext, id: string) {
    const c = await tx.conversation.findUnique({ where: { id }, include: { messages: { orderBy: { seq: 'asc' } } } });
    if (!c || !this.codes(a).includes(c.agentCode)) throw new NotFoundException('Conversation not found');
    return c;
  }
  /** A reply by a member of staff takes the conversation over from the AI, whatever it was doing. */
  async reply(a: AuthContext, cid: string, id: string, text: string) {
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const c = await this.staffOne(tx, a, id);
      await append(tx, c, { author: 'PERSON', authorUserId: a.userId }, text);
      await tx.conversation.update({ where: { id }, data: { status: 'ANSWERED' } });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'conversation.person_replied', entityType: 'conversation', entityId: id, correlationId: cid });
      return this.view(await this.staffOne(tx, a, id));
    });
  }
  async giveBack(a: AuthContext, cid: string, id: string) {
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const c = await this.staffOne(tx, a, id);
      if (c.status === 'OPEN') throw new ConflictException('The AI helper already has this conversation');
      await tx.conversation.update({ where: { id }, data: { status: 'OPEN' } });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'conversation.given_back', entityType: 'conversation', entityId: id, correlationId: cid });
      return this.view(await this.staffOne(tx, a, id));
    });
  }

  private view(c: Full) {
    return {
      id: c.id, agent: c.agentCode, status: c.status, createdAt: c.createdAt, updatedAt: c.updatedAt,
      disclosure: 'You are talking to an AI assistant. It never decides a claim. You can ask for a person at any time. / আপনি একটি এআই সহকারীর সাথে কথা বলছেন। যেকোনো সময় একজন মানুষ চাইতে পারেন।',
      notice: c.status === 'WAITING_PERSON' ? 'One of our people will answer you here. / আমাদের একজন কর্মী এখানেই উত্তর দেবেন।' : null,
      messages: c.messages.map((m) => { const { state: _state, ...data } = m.data as Record<string, unknown>; return { id: m.id, seq: m.seq, author: m.author, text: m.text, data, at: m.createdAt }; }),
    };
  }
}
