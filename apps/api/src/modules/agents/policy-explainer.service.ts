import { Injectable, NotFoundException } from '@nestjs/common';
import { formatTaka } from '@rokkhok/shared';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { ClaimsService } from '../claims/claims.service';
import { assessClaim } from '../claims/rules';
import { PolicyVersionService } from '../ledger/policy-version.service';
import { AgentRuntime } from './runtime.service';
import { questionRequest, verifyQuestion, type Understood } from './skills/question';

const AGENT = 'policy_explainer';
const DAY = 86400000;
export type CoverVerdict = 'LIKELY_COVERED' | 'PARTLY_COVERED' | 'NOT_COVERED_NOW' | 'MAY_BE_EXCLUDED' | 'INFORMATION' | 'ASK_A_PERSON';
interface L10n { en: string; bn?: string }
interface Answer { verdict: CoverVerdict; answer: string; clause: { code: string; text: string } | null; calculation: { claimedPaisa: number; payablePaisa: number; reasonCode: string | null } | null }

/**
 * Agent 2, "Would I be covered?". The model only works out which clause the question is about. The answer
 * itself is calculated by the same rules that pay claims and worded by a template, so it cannot promise more
 * than the policy does.
 */
@Injectable()
export class PolicyExplainerService {
  constructor(private readonly prisma: PrismaService, private readonly runtime: AgentRuntime, private readonly claims: ClaimsService, private readonly versions: PolicyVersionService, private readonly clock: ClockService) {}

  async ask(a: AuthContext, cid: string, policyId: string, b: { question: string; onDate?: Date }) {
    const now = await this.clock.now(); const on = b.onDate ?? now;
    const ctx = await this.prisma.withSystem('policy question', async (tx) => {
      const party = await tx.party.findUnique({ where: { userId: a.userId } });
      const own = party && (await tx.policy.findFirst({ where: { id: policyId, partyId: party.id }, select: { id: true } }));
      if (!own) throw new NotFoundException('Policy not found');
      return { ...(await this.claims.policyContext(tx, policyId)), version: await this.versions.asOf(tx, policyId, on, now) };
    });
    const benefits = ctx.coverages.map((c) => ({ code: c.code, name: c.name.en })), exclusions = ctx.definition.exclusions.map((x) => ({ code: x.code, name: x.text.en }));
    const tenantId = ctx.policy.tenantId, subject = { type: 'policy', id: policyId };
    const { runId, value: u } = await this.runtime.think({ agentCode: AGENT, tenantId, userId: a.userId, subject, cid }, questionRequest(b.question, benefits, exclusions), (f) => { const v = verifyQuestion(f, benefits, exclusions); return { value: v, confidence: v.confidence }; });
    // Asking the rules engine is a tool call like any other: a suspended agent is stopped here as well.
    const act = await this.prisma.withTenant(tenantId, (tx) => this.runtime.act(tx, { tenantId, agentCode: AGENT, runId, tool: 'assess_cover', input: { ...u, onDate: on.toISOString() }, subject, cid, now }));
    const out = act.status === 'EXECUTED' ? this.compose(u, ctx, on) : this.person(u.language);
    return {
      ...out, onDate: on, runId, confidence: u.confidence, handoff: out.verdict === 'ASK_A_PERSON',
      disclosure: u.language === 'bn' ? 'এটি একটি এআই সহকারীর উত্তর, আপনার পলিসির নিয়ম থেকে হিসাব করা। এটি দাবির সিদ্ধান্ত নয়; দাবির সিদ্ধান্ত সবসময় একজন মানুষ দেখেন।' : 'Answered by an AI assistant using your policy’s own rules. This is a guide, not a claim decision. You can always ask a person.',
    };
  }

  private person(lang: 'en' | 'bn'): Answer {
    return { verdict: 'ASK_A_PERSON', clause: null, calculation: null, answer: lang === 'bn' ? 'আমি নিশ্চিত নই। অনুগ্রহ করে আমাদের একজন কর্মীর সাথে কথা বলুন; আপনার প্রশ্নটি তাঁকে বলুন।' : 'I am not sure about this one, and I would rather not guess. Please ask one of our people.' };
  }

  private compose(u: Understood, ctx: Awaited<ReturnType<ClaimsService['policyContext']>> & { version: Awaited<ReturnType<PolicyVersionService['asOf']>> }, on: Date): Answer {
    const bn = u.language === 'bn', t = (en: string, b: string) => (bn ? b : en), l = (x: L10n) => (bn ? x.bn ?? x.en : x.en), tk = (p: number) => formatTaka(p, bn ? 'bn' : 'en');
    const d = (x: Date) => x.toISOString().slice(0, 10);
    const p = ctx.policy, status = ctx.version?.status ?? p.status, starts = ctx.version?.startsAt ?? p.startsAt, ends = ctx.version?.endsAt ?? p.endsAt;
    if (u.confidence < 0.5 || u.topic === 'OTHER') return this.person(u.language);
    if (u.topic === 'NOMINEE') {
      const n = ctx.version?.nominees ?? [];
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
    const r = assessClaim({ coverages: ctx.coverages, policyStatus: status, policyStartsAt: starts, policyEndsAt: ends, lossDate: on, lines: [{ benefit: c.code, description: 'question', amountPaisa: claimed }], utilisedPaisa: ctx.utilised, possibleDuplicate: false });
    const line = r.lines[0], pay = r.eligiblePaisa;
    const facts = [c.limit !== null ? t(`limit ${tk(c.limit)}`, `সীমা ${tk(c.limit)}`) : '', c.deductible ? t(`you pay the first ${tk(c.deductible)}`, `প্রথম ${tk(c.deductible)} আপনি দেবেন`) : '', c.coPayPct ? t(`you pay ${c.coPayPct}%`, `${c.coPayPct}% আপনি দেবেন`) : '', c.waitingDays ? t(`starts after ${c.waitingDays} days`, `${c.waitingDays} দিন পর শুরু`) : ''].filter(Boolean).join('; ');
    const clause = { code: c.code, text: `${l(c.name)}${facts ? `: ${facts}` : ''}` };
    const calculation = { claimedPaisa: claimed, payablePaisa: pay, reasonCode: line.reasonCode };
    if (line.reasonCode === 'POLICY_NOT_IN_FORCE') return { verdict: 'NOT_COVERED_NOW', clause, calculation, answer: t(`Not on ${d(on)}: your policy was not in force on that date.`, `${d(on)} তারিখে নয়: ওই দিন আপনার পলিসি চালু ছিল না।`) };
    if (line.reasonCode === 'WAITING_PERIOD') { const from = d(new Date(starts!.getTime() + c.waitingDays * DAY)); return { verdict: 'NOT_COVERED_NOW', clause, calculation, answer: t(`Not yet on ${d(on)}. ${l(c.name)} has a waiting period of ${c.waitingDays} days, so it starts on ${from}.`, `${d(on)} তারিখে এখনও নয়। ${l(c.name)} এর অপেক্ষাকাল ${c.waitingDays} দিন, শুরু হবে ${from} তারিখে।`) }; }
    if (u.amountPaisa === null) return { verdict: 'LIKELY_COVERED', clause, calculation: null, answer: t(`Yes, this looks covered under "${l(c.name)}", up to ${tk(pay)} today.`, `হ্যাঁ, এটি "${l(c.name)}" এর আওতায় পড়ে বলে মনে হয়, আজকের হিসাবে ${tk(pay)} পর্যন্ত।`) };
    if (pay < claimed) return { verdict: 'PARTLY_COVERED', clause, calculation, answer: t(`Partly. Of ${tk(claimed)}, the policy would pay about ${tk(pay)} under "${l(c.name)}".`, `আংশিক। ${tk(claimed)} এর মধ্যে "${l(c.name)}" থেকে প্রায় ${tk(pay)} পাওয়া যাবে।`) };
    return { verdict: 'LIKELY_COVERED', clause, calculation, answer: t(`Yes, this looks covered. The policy would pay about ${tk(pay)} under "${l(c.name)}".`, `হ্যাঁ, এটি আওতায় পড়ে বলে মনে হয়। "${l(c.name)}" থেকে প্রায় ${tk(pay)} পাওয়া যাবে।`) };
  }
}
