import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { ProductDefinition, resolveCoverages } from '@rokkhok/product-schemas';
import { formatTaka } from '@rokkhok/shared';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { ClaimsService } from '../claims/claims.service';
import { assessClaim } from '../claims/rules';
import { PolicyVersionService } from '../ledger/policy-version.service';
import { CatalogService } from '../products/catalog.service';
import { AgentRuntime } from './runtime.service';
import { questionRequest, verifyQuestion, type Understood } from './skills/question';

const AGENT = 'policy_explainer';
const DAY = 86400000;
export type CoverVerdict = 'LIKELY_COVERED' | 'PARTLY_COVERED' | 'NOT_COVERED_NOW' | 'MAY_BE_EXCLUDED' | 'INFORMATION' | 'ASK_A_PERSON';
interface L10n { en: string; bn?: string }
/** What an answer is calculated from. On a quote nothing has started or been used yet, and we say what we assumed. */
interface Facts { definition: ProductDefinition; coverages: ReturnType<typeof resolveCoverages>; status: string; startsAt: Date | null; endsAt: Date | null; nominees: { name: string; sharePct: number }[]; usedPaisa: number; quote?: { afterDays?: number } }
interface Answer { verdict: CoverVerdict; answer: string; clause: { code: string; text: string } | null; calculation: { claimedPaisa: number; payablePaisa: number; reasonCode: string | null } | null }

/**
 * Agent 2, "Would I be covered?". The model only works out which clause the question is about. The answer
 * itself is calculated by the same rules that pay claims and worded by a template, so it cannot promise more
 * than the policy does.
 */
@Injectable()
export class PolicyExplainerService {
  constructor(private readonly prisma: PrismaService, private readonly runtime: AgentRuntime, private readonly claims: ClaimsService, private readonly versions: PolicyVersionService, private readonly clock: ClockService, private readonly catalog: CatalogService) {}

  async ask(a: AuthContext, cid: string, policyId: string, b: { question: string; onDate?: Date }) {
    const now = await this.clock.now(); const on = b.onDate ?? now;
    const ctx = await this.prisma.withSystem('policy question', async (tx) => {
      const party = await tx.party.findUnique({ where: { userId: a.userId } });
      const own = party && (await tx.policy.findFirst({ where: { id: policyId, partyId: party.id }, select: { id: true } }));
      if (!own) throw new NotFoundException('Policy not found');
      return { ...(await this.claims.policyContext(tx, policyId, { at: on, now })), version: await this.versions.asOf(tx, policyId, on, now) };
    });
    return this.answer(a, cid, ctx.policy.tenantId, { type: 'policy', id: policyId }, b.question, on, now, {
      definition: ctx.definition, coverages: ctx.coverages, status: ctx.status, startsAt: ctx.startsAt, endsAt: ctx.version?.endsAt ?? ctx.policy.endsAt, nominees: ctx.version?.nominees ?? [], usedPaisa: ctx.utilised + ctx.reserved,
    });
  }

  /** The same rules, before buying: as if the customer had bought this quote today. */
  async askQuote(a: AuthContext, cid: string, quoteId: string, b: { question: string; afterDays?: number }) {
    const now = await this.clock.now(), q = await this.catalog.quoted(quoteId);
    if (!q) throw new NotFoundException('Quote not found');
    if (q.totalPaisa === null || q.expiresAt < now) throw new ConflictException('This quote is no longer valid. Please get a new one.');
    const endsAt = new Date(now); endsAt.setUTCFullYear(endsAt.getUTCFullYear() + (q.line === 'LIFE' ? Number(q.input.termYears ?? 1) : 1));
    return this.answer(a, cid, q.tenantId, { type: 'quote', id: q.id }, b.question, new Date(now.getTime() + (b.afterDays ?? 0) * DAY), now, { definition: q.definition, coverages: q.coverages, status: 'IN_FORCE', startsAt: now, endsAt, nominees: [], usedPaisa: 0, quote: { afterDays: b.afterDays } });
  }

  private async answer(a: AuthContext, cid: string, tenantId: string, subject: { type: string; id: string }, question: string, asked: Date, now: Date, ctx: Facts) {
    const benefits = ctx.coverages.map((c) => ({ code: c.code, name: c.name.en })), exclusions = ctx.definition.exclusions.map((x) => ({ code: x.code, name: x.text.en }));
    const { runId, value: u } = await this.runtime.think({ agentCode: AGENT, tenantId, userId: a.userId, subject, cid }, questionRequest(question, benefits, exclusions), (f) => { const v = verifyQuestion(f, benefits, exclusions); return { value: v, confidence: v.confidence }; });
    // Before buying, without a date, the useful answer is the one after the waiting period; the wait is always said.
    const wait = ctx.quote && ctx.quote.afterDays === undefined ? ctx.coverages.find((c) => c.code === u.benefit)?.waitingDays ?? 0 : 0, on = new Date(asked.getTime() + wait * DAY);
    // Asking the rules engine is a tool call like any other: a suspended agent is stopped here as well.
    const act = await this.prisma.withTenant(tenantId, (tx) => this.runtime.act(tx, { tenantId, agentCode: AGENT, runId, tool: 'assess_cover', input: { ...u, onDate: on.toISOString() }, subject, cid, now }));
    const out = act.status === 'EXECUTED' ? this.compose(u, ctx, on) : this.person(u.language);
    return {
      ...out, onDate: on, runId, confidence: u.confidence, handoff: out.verdict === 'ASK_A_PERSON',
      disclosure: u.language === 'bn' ? ctx.quote ? 'এটি একটি এআই সহকারীর উত্তর, এই পলিসির নিয়ম থেকে হিসাব করা, যেন আপনি আজ কিনেছেন। এটি প্রতিশ্রুতি নয়; প্রতিটি দাবি একজন মানুষ দেখেন।' : 'এটি একটি এআই সহকারীর উত্তর, আপনার পলিসির নিয়ম থেকে হিসাব করা। এটি দাবির সিদ্ধান্ত নয়; দাবির সিদ্ধান্ত সবসময় একজন মানুষ দেখেন।' : ctx.quote ? 'Answered by an AI assistant using this policy’s own rules, as if you had bought it today. This is a guide, not a promise. You can always ask a person.' : 'Answered by an AI assistant using your policy’s own rules. This is a guide, not a claim decision. You can always ask a person.',
    };
  }

  private person(lang: 'en' | 'bn'): Answer {
    return { verdict: 'ASK_A_PERSON', clause: null, calculation: null, answer: lang === 'bn' ? 'আমি নিশ্চিত নই। অনুগ্রহ করে আমাদের একজন কর্মীর সাথে কথা বলুন; আপনার প্রশ্নটি তাঁকে বলুন।' : 'I am not sure about this one, and I would rather not guess. Please ask one of our people.' };
  }

  private compose(u: Understood, ctx: Facts, on: Date): Answer {
    const bn = u.language === 'bn', t = (en: string, b: string) => (bn ? b : en), l = (x: L10n) => (bn ? x.bn ?? x.en : x.en), tk = (p: number) => formatTaka(p, bn ? 'bn' : 'en');
    const d = (x: Date) => x.toISOString().slice(0, 10);
    // Climate cover pays on a measurement, not on damage, so no rule about claims answers this.
    if (ctx.definition.line === 'CLIMATE') return { verdict: 'INFORMATION', clause: null, calculation: null, answer: t('This cover does not pay for damage. It pays a fixed amount when the measurement in your area crosses the agreed line, and nothing if it stays below. You do not need to claim.', 'এই কভার ক্ষতির হিসাব করে টাকা দেয় না। আপনার এলাকার পরিমাপ নির্ধারিত সীমা পার হলে নির্দিষ্ট টাকা দেয়, সীমার নিচে থাকলে কিছুই দেয় না। আপনাকে দাবি করতে হবে না।') };
    const status = ctx.status, starts = ctx.startsAt, ends = ctx.endsAt;
    if (u.confidence < 0.5 || u.topic === 'OTHER') return this.person(u.language);
    if (ctx.quote && (u.topic === 'NOMINEE' || u.topic === 'PERIOD')) return { verdict: 'INFORMATION', clause: null, calculation: null, answer: u.topic === 'NOMINEE' ? t('You name your nominees when you buy, and you can change them later.', 'কেনার সময় আপনি নমিনি ঠিক করেন, পরে বদলানোও যায়।') : t(`Bought today, your cover would run from ${d(starts!)} to ${d(ends!)}.`, `আজ কিনলে আপনার কভার ${d(starts!)} থেকে ${d(ends!)} পর্যন্ত চলবে।`) };
    if (u.topic === 'NOMINEE') {
      const n = ctx.nominees;
      return { verdict: 'INFORMATION', clause: null, calculation: null, answer: n.length ? t(`On ${d(on)} your nominees are: ${n.map((x) => `${x.name} (${x.sharePct}%)`).join(', ')}.`, `${d(on)} তারিখে আপনার নমিনি: ${n.map((x) => `${x.name} (${x.sharePct}%)`).join(', ')}।`) : t('No nominee is recorded on this policy for that date.', 'ওই তারিখে এই পলিসিতে কোনো নমিনি নেই।') };
    }
    if (u.topic === 'PERIOD') return { verdict: 'INFORMATION', clause: null, calculation: null, answer: starts && ends ? t(`Your cover runs from ${d(starts)} to ${d(ends)}.`, `আপনার কভার ${d(starts)} থেকে ${d(ends)} পর্যন্ত।`) : t('This policy has not started yet.', 'এই পলিসি এখনও শুরু হয়নি।') };
    if (u.exclusion) {
      const x = ctx.definition.exclusions.find((e) => e.code === u.exclusion)!;
      return { verdict: 'MAY_BE_EXCLUDED', calculation: null, clause: { code: x.code, text: l(x.text) }, answer: t(`This may fall under something your policy does not cover: "${l(x.text)}". A person decides every claim, so you can still file it.`, `এটি আপনার পলিসির বাইরে পড়তে পারে: "${l(x.text)}"। প্রতিটি দাবি একজন মানুষ দেখেন, তাই আপনি দাবি করতে পারেন।`) };
    }
    const c = ctx.coverages.find((x) => x.code === u.benefit);
    if (!c) return this.person(u.language);
    const claimed = u.amountPaisa ?? c.limit ?? 0;
    const r = assessClaim({ coverages: ctx.coverages, policyStatus: status, policyStartsAt: starts, policyEndsAt: ends, lossDate: on, lines: [{ benefit: c.code, description: 'question', amountPaisa: claimed }], utilisedPaisa: ctx.usedPaisa, possibleDuplicate: false });
    const line = r.lines[0], pay = r.eligiblePaisa;
    const facts = [c.limit !== null ? t(`limit ${tk(c.limit)}`, `সীমা ${tk(c.limit)}`) : '', c.deductible ? t(`you pay the first ${tk(c.deductible)}`, `প্রথম ${tk(c.deductible)} আপনি দেবেন`) : '', c.coPayPct ? t(`you pay ${c.coPayPct}%`, `${c.coPayPct}% আপনি দেবেন`) : '', c.waitingDays ? t(`starts after ${c.waitingDays} days`, `${c.waitingDays} দিন পর শুরু`) : ''].filter(Boolean).join('; ');
    const clause = { code: c.code, text: `${l(c.name)}${facts ? `: ${facts}` : ''}` };
    const calculation = { claimedPaisa: claimed, payablePaisa: pay, reasonCode: line.reasonCode };
    if (line.reasonCode === 'POLICY_NOT_IN_FORCE') return { verdict: 'NOT_COVERED_NOW', clause, calculation, answer: t(`Not on ${d(on)}: your policy was not in force on that date.`, `${d(on)} তারিখে নয়: ওই দিন আপনার পলিসি চালু ছিল না।`) };
    if (line.reasonCode === 'WAITING_PERIOD') { const from = d(new Date(starts!.getTime() + c.waitingDays * DAY)); return { verdict: 'NOT_COVERED_NOW', clause, calculation, answer: t(`Not yet on ${d(on)}. ${l(c.name)} has a waiting period of ${c.waitingDays} days, so it starts on ${from}.`, `${d(on)} তারিখে এখনও নয়। ${l(c.name)} এর অপেক্ষাকাল ${c.waitingDays} দিন, শুরু হবে ${from} তারিখে।`) }; }
    const later = ctx.quote && ctx.quote.afterDays === undefined && c.waitingDays ? t(` This starts ${c.waitingDays} days after you buy.`, ` কেনার ${c.waitingDays} দিন পর এটি শুরু হয়।`) : '', today = ctx.quote ? t('', '') : t(' today', 'আজকের হিসাবে ');
    if (u.amountPaisa === null) return { verdict: 'LIKELY_COVERED', clause, calculation: null, answer: t(`Yes, this looks covered under "${l(c.name)}", up to ${tk(pay)}${today}.${later}`, `হ্যাঁ, এটি "${l(c.name)}" এর আওতায় পড়ে বলে মনে হয়, ${today}${tk(pay)} পর্যন্ত।${later}`) };
    if (pay < claimed) return { verdict: 'PARTLY_COVERED', clause, calculation, answer: t(`Partly. Of ${tk(claimed)}, the policy would pay about ${tk(pay)} under "${l(c.name)}".${later}`, `আংশিক। ${tk(claimed)} এর মধ্যে "${l(c.name)}" থেকে প্রায় ${tk(pay)} পাওয়া যাবে।${later}`) };
    return { verdict: 'LIKELY_COVERED', clause, calculation, answer: t(`Yes, this looks covered. The policy would pay about ${tk(pay)} under "${l(c.name)}".${later}`, `হ্যাঁ, এটি আওতায় পড়ে বলে মনে হয়। "${l(c.name)}" থেকে প্রায় ${tk(pay)} পাওয়া যাবে।${later}`) };
  }
}
