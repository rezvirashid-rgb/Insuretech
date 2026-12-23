import { ConflictException, ForbiddenException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash, randomInt } from 'node:crypto';
import type { PhoneCall, Prisma } from '@prisma/client';
import { formatTaka } from '@rokkhok/shared';
import { SmsPort } from '../../../adapters/sms/sms.port';
import { SpeechPort } from '../../../adapters/speech/speech.port';
import { AuditService } from '../../../platform/audit/audit.service';
import { ClockService } from '../../../platform/clock/clock.service';
import { env } from '../../../platform/env';
import type { AuthContext } from '../../../platform/http/auth-context';
import { PrismaService, type Tx } from '../../../platform/prisma/prisma.service';
import { dhakaDate } from '../../billing/helpers';
import { CatalogService } from '../../products/catalog.service';
import { L, VOICE, money } from '../conversations/desk';
import { AgentRuntime } from '../runtime.service';
import { turnRequest, verifyTurn, type Known, type Turn, type TurnContext } from '../skills/turn';
import type { OpenClaimInput } from '../tools';

const AGENT = 'voice_guide';
type Lang = 'en' | 'bn';
interface State { lang: Lang; known: Known; asked: string[]; unclear: number; code?: { hash: string; tries: number; then: string }; confirm?: OpenClaimInput }
interface Said { who: 'CALLER' | 'US'; text: string; heard?: string }
interface Out { say: string; callBack?: string; end?: boolean }
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
/** Steps that tell or change something about one person need the code typed on the keypad first. */
const PERSONAL = ['covered', 'open_claim', 'money', 'buy'];
export const GREETING = 'রক্ষক। আপনি একটি কম্পিউটার সহকারীর (AI) সাথে কথা বলছেন, মানুষের সাথে নয়। কথাগুলো লিখে রাখা হয়। রাজি থাকলে ১ চাপুন; যেকোনো সময় কর্মীর জন্য ০ চাপুন।\nRokkhok. You are talking to an AI helper, not a person. The words are written down. Press 1 to agree; press 0 at any time for a person.';

/**
 * The phone line (ADR-027). The model only names what the caller wants; our code checks who is calling, words every
 * answer and reads back anything it will act on. Anything unclear twice, or a stopped agent, goes to a call-back list.
 */
@Injectable()
export class VoiceService {
  constructor(private readonly prisma: PrismaService, private readonly runtime: AgentRuntime, private readonly clock: ClockService, private readonly audit: AuditService, private readonly sms: SmsPort, private readonly speech: SpeechPort, private readonly catalog: CatalogService) {}

  async call(from: string) {
    const now = await this.clock.now();
    return this.prisma.withSystem('phone call', async (tx) => {
      const tenant = await tx.tenant.findUniqueOrThrow({ where: { code: env().HOUSE_INSURER } });
      const c = await tx.phoneCall.create({ data: { tenantId: tenant.id, fromNumber: from, status: 'CONSENT', turns: [{ who: 'US', text: GREETING }] as unknown as Prisma.InputJsonValue, createdAt: now, updatedAt: now } });
      return { id: c.id, say: GREETING, status: c.status };
    });
  }

  /** One thing the caller does: keys pressed, or words spoken. */
  async turn(id: string, cid: string, input: { keys?: string; say?: string; noise?: number }) {
    const call = await this.prisma.withSystem('phone turn', (tx) => tx.phoneCall.findUnique({ where: { id } }));
    if (!call) throw new NotFoundException('No such call');
    if (call.status !== 'CONSENT' && call.status !== 'OPEN') throw new ConflictException('The call has ended');
    const s: State = { lang: 'bn', known: {}, asked: [], unclear: 0, ...(call.state as object) };
    let heard: { text: string; confidence: number } | null = null;
    let out: Out, status = call.status, userId = call.userId;
    const t = () => L(s.lang);
    try {
      if (input.keys === '0') out = this.toPerson(s, 'The caller pressed 0');
      else if (status === 'CONSENT') {
        if (input.keys === '1') { status = 'OPEN'; out = { say: 'বলুন: দাম, আমার কভার, দাবি, নাকি আমার টাকা?\nSay: price, my cover, a claim, or my money.' }; }
        else out = { say: 'ঠিক আছে, রাখছি।\nAll right, goodbye.', end: true };
      } else if (s.code) {
        if (!input.keys) out = { say: t()('Please type the code on your keypad. Do not say it aloud.', 'কোডটি ফোনের বোতামে চাপুন। মুখে বলবেন না।') };
        else if (sha(`${id}:${input.keys}`) === s.code.hash) {
          userId = (await this.caller(call.fromNumber))!.userId; const then = s.code.then; delete s.code;
          out = await this.step(call, s, userId, then, cid);
        } else if (++s.code.tries >= 3) out = this.toPerson(s, 'Three wrong codes');
        else out = { say: t()('That code is not right. Please try again.', 'কোডটি মিলল না। আবার চাপুন।') };
      } else if (s.confirm) {
        if (input.keys === '1') out = await this.open(call, s, userId!);
        else if (input.keys === '2') { delete s.confirm; s.known = {}; out = { say: t()('I have not opened anything. Please tell me again.', 'কিছু খুলিনি। আবার বলুন।') }; }
        else out = { say: t()('Press 1 to open the claim, 2 to change it.', 'দাবি খুলতে ১, বদলাতে ২ চাপুন।') };
      } else if (input.say !== undefined) {
        heard = await this.speech.hear(input.say, input.noise ?? 0);
        const v = await this.understand(call, s, heard.text, cid);
        if (/[ঀ-৿]/.test(input.say)) s.lang = 'bn'; else if (/[a-z]{3}/i.test(input.say)) s.lang = 'en';
        const unclear = v.step === 'UNCLEAR' || v.step === 'FINISH' || (heard.confidence < 0.5 && !['ASK_PERSON', 'money', 'covered'].includes(v.step));
        if (v.step === 'ASK_PERSON') out = this.toPerson(s, 'The caller asked for a person');
        else if (unclear) out = ++s.unclear >= 2 ? this.toPerson(s, 'Not understood twice') : { say: t()('I did not catch that. Price, your cover, a claim, or your money?', 'বুঝতে পারিনি। দাম, আপনার কভার, দাবি, নাকি টাকা?') };
        else { s.unclear = 0; s.known = { ...s.known, ...v.fields }; out = await this.step(call, s, userId, v.step, cid); }
      } else out = { say: t()('Tell me what you need, or press 0 for a person.', 'কী দরকার বলুন, বা কর্মীর জন্য ০ চাপুন।') };
    } catch (e) {
      // Stopped, out of budget or refused: a person takes the call over.
      if (!(e instanceof HttpException)) throw e;
      out = this.toPerson(s, `The helper could not go on: ${e.message}`);
    }
    if (out.callBack) status = 'CALL_BACK'; else if (out.end) status = 'ENDED';
    const now = await this.clock.now(call.tenantId);
    const mine: Said[] = [{ who: 'CALLER', text: input.keys !== undefined ? (s.code || /^\d{4,}$/.test(input.keys) ? 'keys: ****' : `keys: ${input.keys}`) : input.say ?? '', ...(heard && heard.text !== input.say ? { heard: heard.text } : {}) }, { who: 'US', text: out.say }];
    await this.prisma.withSystem('phone turn saved', async (tx) => {
      // Two inputs at once: the second finds the row moved and is refused.
      const u = await tx.phoneCall.updateMany({ where: { id, updatedAt: call.updatedAt, status: call.status }, data: { status, userId, state: s as unknown as Prisma.InputJsonValue, turns: [...(call.turns as unknown as Said[]), ...mine] as unknown as Prisma.InputJsonValue, callBackReason: out.callBack, updatedAt: now.getTime() === call.updatedAt.getTime() ? new Date(now.getTime() + 1) : now } });
      if (!u.count) throw new ConflictException('One moment, please');
      if (out.callBack) await this.audit.record(tx, { tenantId: call.tenantId, action: 'phone.call_back_needed', entityType: 'phone_call', entityId: id, reason: out.callBack, correlationId: cid });
    });
    return { id, say: out.say, status };
  }

  private toPerson(s: State, why: string): Out {
    delete s.confirm; delete s.code;
    return { say: L(s.lang)('One of our people will call you back on this number.', 'আমাদের একজন কর্মী এই নম্বরে আপনাকে ফোন করবেন।'), callBack: why };
  }

  private async understand(call: PhoneCall, s: State, text: string, cid: string): Promise<Turn> {
    const turn: TurnContext = { steps: VOICE.steps, fields: VOICE.fields, known: s.known, asked: s.asked, done: [], today: dhakaDate(await this.clock.now(call.tenantId)) };
    return (await this.runtime.think({ agentCode: AGENT, tenantId: call.tenantId, userId: call.userId ?? undefined, subject: { type: 'phone_call', id: call.id }, cid }, turnRequest(text, turn), (f) => { const v = verifyTurn(f, text, turn); return { value: v, confidence: v.confidence }; })).value;
  }

  /** The customer who has this number, or nothing. */
  private caller(number: string) {
    return this.prisma.withSystem('phone caller', async (tx) => {
      const m = await tx.membership.findFirst({ where: { user: { mobile: number }, roles: { has: 'CUSTOMER' } }, include: { organization: true } });
      return m ? { userId: m.userId, orgId: m.organizationId, orgType: m.organization.type } : null;
    });
  }
  private async use(call: PhoneCall, tool: string, input: unknown, o: { amountPaisa?: number; subject?: { type: string; id: string } } = {}) {
    const now = await this.clock.now(call.tenantId);
    const run = await this.prisma.withTenant(call.tenantId, (tx) => tx.agentRun.findFirstOrThrow({ where: { agentCode: AGENT, subjectId: call.id }, orderBy: { createdAt: 'desc' }, select: { id: true } }));
    const r = await this.prisma.withTenant(call.tenantId, (tx) => this.runtime.act(tx, { tenantId: call.tenantId, agentCode: AGENT, runId: run.id, tool, input, amountPaisa: o.amountPaisa, subject: o.subject ?? { type: 'phone_call', id: call.id }, cid: call.id, now }));
    for (const m of r.sms ?? []) await this.sms.send(m);
    if (r.status === 'BLOCKED') throw new ForbiddenException('The helper is not allowed to do this now');
    return r;
  }

  private async step(call: PhoneCall, s: State, userId: string | null, step: string, cid: string): Promise<Out> {
    const t = L(s.lang), bn = s.lang === 'bn';
    s.asked = []; s.known.intent = step;
    if (PERSONAL.includes(step) && !userId) {
      if (!(await this.caller(call.fromNumber))) {
        await this.sms.send({ to: call.fromNumber, kind: 'PHONE_LINK', body: 'Rokkhok: see cover and buy at /shop. রক্ষক: কভার দেখতে ও কিনতে /shop' });
        return { say: t('I do not know this number. I have sent you a link, and one of our people can call you: press 0 for that.', 'এই নম্বর আমাদের কাছে নেই। একটি লিংক পাঠিয়েছি; কর্মীর ফোন চাইলে ০ চাপুন।') };
      }
      const code = env().DEMO_MODE && env().DEMO_FIXED_OTP ? env().DEMO_FIXED_OTP! : String(randomInt(100000, 999999));
      s.code = { hash: sha(`${call.id}:${code}`), tries: 0, then: step };
      await this.sms.send({ to: call.fromNumber, kind: 'OTP', body: `Rokkhok phone code: ${code}. Type it on the keypad. Do not tell anyone. কোডটি বোতামে চাপুন, কাউকে বলবেন না।` });
      return { say: t('First I must know it is you. I sent a code to this number: type it on your keypad.', 'আগে নিশ্চিত হতে হবে যে আপনিই। এই নম্বরে একটি কোড পাঠিয়েছি, বোতামে চাপুন।') };
    }
    if (step === 'price') return this.price(call, s);
    if (step === 'covered') return this.covered(call, s, userId!);
    if (step === 'money') return this.money(call, s, userId!);
    if (step === 'open_claim') return this.claim(call, s, userId!);
    // Buying needs the written warning and consent, so it is finished on the screen.
    await this.sms.send({ to: call.fromNumber, kind: 'PHONE_LINK', body: 'Rokkhok: finish buying here: /shop. রক্ষক: এখানে কেনা শেষ করুন: /shop' });
    return { say: t('I sent a link to this number. Read the warning there and pay there: you can have damage and get nothing if the river stays below the line.', 'এই নম্বরে একটি লিংক পাঠিয়েছি। সেখানে সতর্কতা পড়ে টাকা দিন: নদী সীমার নিচে থাকলে ক্ষতি হলেও টাকা পাবেন না।') };
  }

  private async price(call: PhoneCall, s: State): Promise<Out> {
    const t = L(s.lang), area = s.known.area as string | undefined;
    if (!area) { s.asked = ['area']; return { say: t('Which river area: Char Sonali or Nodipur?', 'কোন নদী এলাকা: চর সোনালী, নাকি নদীপুর?') }; }
    await this.use(call, 'quote_catalogue', { line: 'CLIMATE', area });
    const q = ((await this.catalog.quote('CLIMATE', { riverArea: area, payout: 'T10' })) as { productCode: string; status: string; premium: { total: number } | null }[]).find((r) => r.status === 'OK' && r.premium);
    if (!q) return { say: t('Flood cover is not on sale for this area now.', 'এই এলাকায় এখন বন্যা কভার বিক্রি হচ্ছে না।') };
    return { say: t(`Flood cover for one family pays ${formatTaka(10_000_00)} and costs ${money(q.premium!.total, s.lang)}. You can have damage and get nothing if the river stays below the line. To buy, say "buy".`, `এক পরিবারের বন্যা কভার ${money(10_000_00, s.lang)} দেয়, দাম ${money(q.premium!.total, s.lang)}। নদী সীমার নিচে থাকলে ক্ষতি হলেও টাকা পাবেন না। কিনতে বলুন "কিনব"।`) };
  }

  private mine(tx: Tx, userId: string, tenantId: string) {
    return tx.party.findUnique({ where: { userId } }).then(async (p) => ({ party: p, policies: p ? await tx.policy.findMany({ where: { partyId: p.id, tenantId, startsAt: { not: null } }, orderBy: { startsAt: 'desc' }, take: 20 }) : [] }));
  }
  private async covered(call: PhoneCall, s: State, userId: string): Promise<Out> {
    const t = L(s.lang), now = await this.clock.now(call.tenantId);
    await this.use(call, 'read_my_claims', { covers: true });
    const { policies } = await this.prisma.withTenant(call.tenantId, (tx) => this.mine(tx, userId, call.tenantId));
    const live = policies.filter((p) => p.status === 'IN_FORCE' && (!p.endsAt || p.endsAt > now));
    if (!live.length) return { say: t('You have no cover with us that is in force today.', 'আজ আপনার কোনো চালু কভার নেই।') };
    const NAME: Record<string, [string, string]> = { HEALTH: ['health', 'স্বাস্থ্য'], MOTOR: ['vehicle', 'গাড়ি'], LIFE: ['life', 'জীবন'], CLIMATE: ['flood or earthquake', 'বন্যা বা ভূমিকম্প'] };
    return { say: t(`In force: ${live.map((p) => `${NAME[p.line][0]} cover ${p.number}`).join(', ')}. For what exactly is paid, please open the app or press 0.`, `চালু আছে: ${live.map((p) => `${NAME[p.line][1]} কভার ${p.number}`).join(', ')}। ঠিক কী কী পাবেন জানতে অ্যাপ দেখুন বা ০ চাপুন।`) };
  }
  private async money(call: PhoneCall, s: State, userId: string): Promise<Out> {
    const t = L(s.lang);
    await this.use(call, 'read_my_claims', { money: true });
    const rows = await this.prisma.withTenant(call.tenantId, async (tx) => {
      const { party } = await this.mine(tx, userId, call.tenantId);
      return party ? tx.payout.findMany({ where: { partyId: party.id }, orderBy: { createdAt: 'desc' }, take: 2 }) : [];
    });
    if (!rows.length) return { say: t('I see no payment to you. If you are waiting for one, press 0.', 'আপনার নামে কোনো পরিশোধ দেখছি না। অপেক্ষায় থাকলে ০ চাপুন।') };
    return { say: rows.map((r) => (r.status === 'PAID' ? t(`${money(Number(r.amountPaisa), s.lang)} has arrived.`, `${money(Number(r.amountPaisa), s.lang)} পৌঁছে গেছে।`) : t(`${money(Number(r.amountPaisa), s.lang)} is on the way, not arrived yet.`, `${money(Number(r.amountPaisa), s.lang)} পাঠানো হচ্ছে, এখনও পৌঁছায়নি।`))).join(' ') };
  }

  /** Asks for what is missing, then reads the whole claim back. Only the keypad opens it. */
  private async claim(call: PhoneCall, s: State, userId: string): Promise<Out> {
    const t = L(s.lang), k = s.known;
    const { policies } = await this.prisma.withTenant(call.tenantId, (tx) => this.mine(tx, userId, call.tenantId));
    const mine = policies.filter((p) => p.line === 'HEALTH' || p.line === 'MOTOR');
    if (!mine.length) return this.toPerson(s, 'A claim without a health or motor policy');
    const kinds = [...new Set(mine.map((p) => p.line))], kind = (k.kind as 'HEALTH' | 'MOTOR' | undefined) ?? (kinds.length === 1 ? (kinds[0] as 'HEALTH') : undefined);
    const fit = mine.filter((p) => p.line === kind);
    if (kind && fit.length !== 1) return this.toPerson(s, 'Which policy is not clear');
    const ask: [string, boolean, string, string][] = [['kind', !kind, 'Is it an illness or a vehicle?', 'অসুখ, নাকি গাড়ি?'], ['what', !k.what, 'What happened?', 'কী হয়েছে?'], ['lossDate', !k.lossDate, 'On which day?', 'কোন দিন?'],
      ['hospital', kind === 'HEALTH' && !k.hospital, 'Which hospital?', 'কোন হাসপাতাল?'], ['amount', kind === 'HEALTH' && !k.amount, 'How many taka is the bill?', 'বিল কত টাকা?']];
    const miss = ask.find((a) => a[1]);
    if (miss) { s.asked = [miss[0]]; return { say: t(miss[2], miss[3]) }; }
    s.confirm = { for: (await this.caller(call.fromNumber))!, kind: kind!, policyId: fit[0].id, what: String(k.what), lossDate: String(k.lossDate), ...(kind === 'HEALTH' ? { hospital: String(k.hospital), amountPaisa: Number(k.amount) } : {}) };
    const facts = `${s.confirm.what}, ${s.confirm.lossDate}${s.confirm.hospital ? `, ${s.confirm.hospital}, ${money(s.confirm.amountPaisa!, s.lang)}` : ''}`;
    return { say: t(`I heard: ${facts}. Press 1 to open the claim, 2 to change it.`, `আমি শুনেছি: ${facts}। দাবি খুলতে ১, বদলাতে ২ চাপুন।`) };
  }
  private async open(call: PhoneCall, s: State, userId: string): Promise<Out> {
    const input = s.confirm!, t = L(s.lang);
    delete s.confirm; s.known = {};
    if (input.for.userId !== userId) return this.toPerson(s, 'The caller changed');
    const r = await this.use(call, 'open_claim', input, { amountPaisa: input.amountPaisa ?? 0, subject: { type: 'policy', id: input.policyId } });
    if (r.status !== 'EXECUTED') return { say: t('I have prepared it. One of our people will open it today.', 'প্রস্তুত করেছি। একজন কর্মী আজ খুলবেন।') };
    return { say: t(`Claim ${r.result.claimNo} is open. A person decides it.`, `দাবি ${r.result.claimNo} খোলা হয়েছে। সিদ্ধান্ত নেবেন একজন কর্মী।`) };
  }

  // ---- staff ----
  list(tenantId: string) {
    return this.prisma.withTenant(tenantId, (tx) => tx.phoneCall.findMany({ orderBy: [{ createdAt: 'desc' }], take: 50, select: { id: true, fromNumber: true, status: true, callBackReason: true, turns: true, createdAt: true } }));
  }
  async calledBack(a: AuthContext, cid: string, id: string, note: string) {
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const u = await tx.phoneCall.updateMany({ where: { id, status: 'CALL_BACK' }, data: { status: 'CALLED_BACK', updatedAt: await this.clock.now(a.tenantId) } });
      if (!u.count) throw new ConflictException('This call is not waiting');
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'phone.called_back', entityType: 'phone_call', entityId: id, reason: note, correlationId: cid });
      return { id, status: 'CALLED_BACK' };
    });
  }
}
