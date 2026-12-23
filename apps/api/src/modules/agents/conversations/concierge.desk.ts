import { HttpException, Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Tx } from '../../../platform/prisma/prisma.service';
import type { OpenClaimInput } from '../tools';
import { CONCIERGE, Desk, L, money, stopped, type StepContext, type StepResult } from './desk';

const ASK: Record<string, [string, string]> = {
  kind: ['is it for an illness or hospital stay, or for a vehicle', 'এটি অসুস্থতা বা হাসপাতালের জন্য, নাকি গাড়ির জন্য'], policy: ['which policy', 'কোন পলিসি'], what: ['what happened', 'কী হয়েছে'], lossDate: ['the date it happened', 'কোন তারিখে'],
  hospital: ['the name of the hospital', 'হাসপাতালের নাম'], amount: ['the total of the bill', 'বিলের মোট টাকা'],
};
const STATE: Record<string, [string, string]> = {
  INTIMATED: ['opened, waiting for the bill', 'খোলা হয়েছে, বিলের অপেক্ষায়'], UNDER_REVIEW: ['being looked at', 'যাচাই চলছে'], APPROVAL_PENDING: ['waiting for one of our people to decide', 'আমাদের কর্মীর সিদ্ধান্তের অপেক্ষায়'],
  APPROVED: ['approved, payment is being prepared', 'অনুমোদিত, টাকা পাঠানোর প্রস্তুতি চলছে'], PAYMENT_INSTRUCTED: ['approved, payment is on its way', 'অনুমোদিত, টাকা পাঠানো হচ্ছে'], PAID: ['paid', 'টাকা দেওয়া হয়েছে'], REJECTED: ['not approved', 'অনুমোদিত হয়নি'], WITHDRAWN: ['withdrawn', 'প্রত্যাহার করা হয়েছে'],
};
export const stateText = (s: string, bn: boolean) => (STATE[s] ?? [s, s])[bn ? 1 : 0];

/** What a claim still needs from the customer, worked out from the record and never from the conversation. */
export async function stillNeeded(tx: Tx, c: { id: string; kind: string; status: string; details: unknown }, bn = false): Promise<string[]> {
  const d = c.details as { confirmation?: string; missingDocuments?: string[]; photos?: unknown[] }, t = L(bn ? 'bn' : 'en');
  if (['PAID', 'REJECTED', 'WITHDRAWN', 'APPROVED', 'PAYMENT_INSTRUCTED'].includes(c.status)) return [];
  const out: string[] = [];
  if (d.confirmation === 'PENDING') out.push(t('your answer: is this you?', 'আপনার উত্তর: এটি কি আপনি?'));
  const photos = (d.photos?.length ?? 0) + (await tx.capture.count({ where: { claimId: c.id } }));
  if (c.kind === 'REIMBURSEMENT' && !photos) out.push(t('a photo of the hospital bill', 'হাসপাতালের বিলের ছবি'));
  if (c.kind === 'MOTOR' && !photos) out.push(t('photos of the damage', 'ক্ষতির ছবি'));
  return [...out, ...(d.missingDocuments ?? [])];
}

/** Agent 4. Opens a claim only after showing exactly what it will file and getting a yes to it. It can never decide one. */
@Injectable()
export class ConciergeDesk extends Desk {
  readonly spec = CONCIERGE;
  readonly help = { en: 'I can open a claim for you, or tell you how a claim is going. What happened?', bn: 'আমি আপনার জন্য দাবি খুলতে পারি, অথবা দাবির অবস্থা জানাতে পারি। কী হয়েছে?' };

  private policies(c: StepContext) {
    return c.tx(async (tx) => {
      const party = await tx.party.findUnique({ where: { userId: c.user.userId } });
      return party ? tx.policy.findMany({ where: { partyId: party.id, tenantId: c.tenantId, line: { in: ['HEALTH', 'MOTOR'] }, startsAt: { not: null } }, orderBy: { startsAt: 'desc' }, take: 20 }) : [];
    });
  }
  async options(c: StepContext) { return { policy: (await this.policies(c)).map((p) => ({ value: p.number!, label: `${p.line === 'HEALTH' ? 'Health' : 'Motor'} policy ${p.number}` })) }; }
  handle(step: string, c: StepContext) { return step === 'open_claim' ? this.open(c) : this.status(c); }

  private async open(c: StepContext): Promise<StepResult> {
    const t = L(c.lang), k = c.known, all = await this.policies(c);
    if (!all.length) return { say: t('I cannot find a health or motor policy of yours here. One of our people will help you.', 'এখানে আপনার কোনো স্বাস্থ্য বা মোটর পলিসি পাইনি। আমাদের একজন কর্মী সাহায্য করবেন।'), handoff: true, stop: true };
    const kinds = [...new Set(all.map((p) => p.line))], kind = (k.kind as string | undefined) ?? (kinds.length === 1 ? kinds[0] : undefined);
    const fit = all.filter((p) => p.line === kind), named = fit.find((p) => p.number === k.policy);
    // Several policies of one kind: prefer the ones that covered the day. If that still leaves a choice, ask.
    const day = k.lossDate ? new Date(`${k.lossDate}T23:59:59Z`) : null;
    const onDay = day ? fit.filter((p) => p.startsAt! <= day && (!p.endsAt || p.endsAt > day)) : fit, one = named ?? (onDay.length === 1 ? onDay[0] : fit.length === 1 ? fit[0] : undefined);
    if (kind && !fit.length) return { say: t(`You have no ${kind === 'HEALTH' ? 'health' : 'motor'} policy with us, so I cannot open this claim. I have asked one of our people to look.`, 'এই ধরনের কোনো পলিসি আপনার নেই, তাই দাবি খুলতে পারছি না। আমাদের একজন কর্মীকে জানিয়েছি।'), handoff: true, stop: true };
    const missing = [!kind && 'kind', k.what === undefined && 'what', k.lossDate === undefined && 'lossDate', kind === 'HEALTH' && k.hospital === undefined && 'hospital', kind === 'HEALTH' && k.amount === undefined && 'amount'].filter(Boolean) as string[];
    if (!missing.length && !one) missing.push('policy');
    if (missing.length) {
      const list = missing.map((m) => (m === 'policy' ? `${ASK.policy[c.lang === 'bn' ? 1 : 0]} (${fit.map((p) => p.number).join(', ')})` : ASK[m][c.lang === 'bn' ? 1 : 0])).join('; ');
      return { say: t(`I can open this for you. Please tell me: ${list}.`, `আমি দাবিটি খুলে দিচ্ছি। অনুগ্রহ করে বলুন: ${list}।`), asked: missing, data: { missing, ...(missing.includes('policy') ? { choices: fit.map((p) => p.number) } : {}) }, forget: ['confirm'], stop: true };
    }
    const o = { kind: kind as 'HEALTH' | 'MOTOR', policyId: one!.id, what: String(k.what), lossDate: String(k.lossDate), ...(kind === 'HEALTH' ? { hospital: String(k.hospital), amountPaisa: Number(k.amount) } : {}) };
    const seal = createHash('sha256').update(JSON.stringify(o)).digest('hex');
    // A yes only counts for exactly the claim we showed. Change one fact and we show it again.
    if (k.confirm !== true || c.memo.shown !== seal) {
      if (k.confirm === false) return { say: t('All right, I have not opened anything. Tell me what to change.', 'ঠিক আছে, আমি কিছু খুলিনি। কী বদলাতে হবে বলুন।'), memo: { shown: null }, forget: ['confirm'], stop: true };
      const facts = [`${t('Policy', 'পলিসি')} ${one!.number}`, `${t('What', 'কী')}: ${o.what}`, `${t('Date', 'তারিখ')}: ${o.lossDate}`, ...(kind === 'HEALTH' ? [`${t('Hospital', 'হাসপাতাল')}: ${o.hospital}`, `${t('Bill', 'বিল')}: ${money(o.amountPaisa!, c.lang)}`] : [])];
      return { say: `${t('This is the claim I will open:', 'আমি এই দাবিটি খুলব:')}\n${facts.map((f) => `• ${f}`).join('\n')}\n${t('Shall I open it?', 'খুলে দেব?')}`, asked: ['confirm'], memo: { shown: seal }, forget: ['confirm'], data: { card: 'CONFIRM_CLAIM' }, stop: true };
    }
    const input: OpenClaimInput = { for: { userId: c.user.userId, orgId: c.user.orgId, orgType: c.user.orgType }, ...o };
    const forget = ['kind', 'what', 'lossDate', 'hospital', 'amount', 'policy', 'confirm'], memo = { shown: null };
    try {
      const r = await c.use('open_claim', input, { amountPaisa: o.amountPaisa ?? 0, subject: { type: 'policy', id: o.policyId } });
      if (r.status === 'BLOCKED') return { ...stopped(c.lang), memo };
      if (r.status !== 'EXECUTED') return { say: t('I have prepared this claim. One of our people will check it and open it today.', 'দাবিটি প্রস্তুত করেছি। আমাদের একজন কর্মী দেখে আজই খুলে দেবেন।'), memo, forget, handoff: true, stop: true };
      const need = await c.tx(async (tx) => stillNeeded(tx, await tx.claim.findUniqueOrThrow({ where: { id: r.result.claimId } }), c.lang === 'bn'));
      const about = kind === 'HEALTH' ? t(` By your policy’s rules about ${money(r.result.eligiblePaisa, 'en')} of it can be paid; one of our people decides.`, ` পলিসির নিয়ম অনুযায়ী এর প্রায় ${money(r.result.eligiblePaisa, 'bn')} দেওয়া যেতে পারে; সিদ্ধান্ত নেবেন আমাদের একজন কর্মী।`) : '';
      return { say: t(`Claim ${r.result.claimNo} is open.${about}${need.length ? ` Still needed: ${need.join('; ')}.` : ''}`, `দাবি ${r.result.claimNo} খোলা হয়েছে।${about}${need.length ? ` এখনও দরকার: ${need.join('; ')}।` : ''}`), data: { card: 'CLAIM_OPENED', claimId: r.result.claimId, claimNo: r.result.claimNo, needed: need }, memo, forget };
    } catch (e) {
      if (!(e instanceof HttpException)) throw e;
      return { say: t(`I could not open this claim: ${e.message}. One of our people will look at it with you.`, 'দাবিটি খুলতে পারিনি। আমাদের একজন কর্মী আপনার সাথে দেখবেন।'), memo, forget: ['confirm'], handoff: true, stop: true };
    }
  }

  private async status(c: StepContext): Promise<StepResult> {
    const t = L(c.lang), bn = c.lang === 'bn';
    if ((await c.use('read_my_claims', { claimNo: c.known.claimNo ?? null })).status !== 'EXECUTED') return stopped(c.lang);
    const rows = await c.tx(async (tx) => {
      const party = await tx.party.findUnique({ where: { userId: c.user.userId } });
      const own = party ? (await tx.policy.findMany({ where: { partyId: party.id, tenantId: c.tenantId }, select: { id: true } })).map((p) => p.id) : [];
      const no = typeof c.known.claimNo === 'string' ? c.known.claimNo.toUpperCase().match(/CLM-[A-Z]+-\d+/)?.[0] : undefined;
      const claims = await tx.claim.findMany({ where: { policyId: { in: own }, ...(no ? { claimNo: no } : {}) }, orderBy: { createdAt: 'desc' }, take: 3 });
      return Promise.all(claims.map(async (x) => ({ claimId: x.id, claimNo: x.claimNo, status: x.status, approvedPaisa: Number(x.approvedPaisa), needed: await stillNeeded(tx, x, bn) })));
    });
    if (!rows.length) return { say: t('I cannot find that claim among yours. Shall I open a new one, or ask one of our people?', 'আপনার দাবির মধ্যে এটি পাইনি। নতুন দাবি খুলব, নাকি আমাদের কর্মীকে জানাব?'), forget: ['claimNo'], data: { claims: [] } };
    return {
      say: rows.map((r) => `• ${r.claimNo}: ${stateText(r.status, bn)}${r.approvedPaisa ? ` (${money(r.approvedPaisa, c.lang)})` : ''}. ${r.needed.length ? t(`Needed from you: ${r.needed.join('; ')}.`, `আপনার কাছে দরকার: ${r.needed.join('; ')}।`) : t('Nothing is needed from you.', 'আপনার কিছু করার নেই।')}`).join('\n'),
      data: { claims: rows }, forget: ['claimNo'],
    };
  }
}
