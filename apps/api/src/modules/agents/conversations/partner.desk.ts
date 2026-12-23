import { Injectable } from '@nestjs/common';
import { Desk, L, money, PARTNER, stopped, type StepContext, type StepResult } from './desk';
import { stateText } from './concierge.desk';

const UNIT: Record<string, [string, string]> = { DAY: ['per day', 'প্রতিদিন'], EACH: ['each', 'প্রতিটি'], PACKAGE: ['for the whole package', 'পুরো প্যাকেজ'] };

/** Agent 10. Every question is limited to the partner's own organisation and one insurer, by our query and not by the prompt. */
@Injectable()
export class PartnerDesk extends Desk {
  readonly spec = PARTNER;
  readonly help = { en: 'I can tell you how a case is going, what price is agreed for a service, or ask for a surveyor visit. Which one?', bn: 'আমি কেসের অবস্থা, কোনো সেবার চুক্তির দাম জানাতে পারি, অথবা সার্ভেয়ার ভিজিট চাইতে পারি। কোনটি?' };

  private prices(c: StepContext) { return c.tx((tx) => tx.tariffItem.findMany({ where: { tenantId: c.tenantId, providerOrgId: c.user.orgId }, orderBy: { code: 'asc' } })); }
  async options(c: StepContext) { return { item: (await this.prices(c)).map((i) => ({ value: i.code, label: i.name })) }; }
  handle(step: string, c: StepContext) { return step === 'agreed_price' ? this.price(c) : step === 'propose_visit' ? this.visit(c) : this.cases(c); }
  private no(c: StepContext) { return typeof c.known.claimNo === 'string' ? c.known.claimNo.toUpperCase().match(/CLM-[A-Z]+-\d+/)?.[0] : undefined; }

  private async cases(c: StepContext): Promise<StepResult> {
    const t = L(c.lang), bn = c.lang === 'bn', no = this.no(c);
    if ((await c.use('read_partner_cases', { claimNo: no ?? null })).status !== 'EXECUTED') return stopped(c.lang);
    const rows = await c.tx(async (tx) => {
      const claims = await tx.claim.findMany({ where: { tenantId: c.tenantId, hospitalOrgId: c.user.orgId, ...(no ? { claimNo: no } : {}) }, include: { disbursements: true }, orderBy: { createdAt: 'desc' }, take: 5 });
      const visits = await tx.surveyAssignment.findMany({ where: { claimId: { in: claims.map((x) => x.id) } } });
      return claims.map((x) => ({ claimNo: x.claimNo, status: x.status, approvedPaisa: Number(x.approvedPaisa), paid: x.disbursements.some((d) => d.status === 'RELEASED' || d.status === 'PAID'), visitAt: visits.find((v) => v.claimId === x.id)?.visitAt ?? null }));
    });
    if (!rows.length) return { say: no ? t(`I cannot find ${no} among your cases with this insurer.`, `এই বীমাকারীর কাছে আপনার কেসের মধ্যে ${no} পাইনি।`) : t('You have no cases with this insurer yet.', 'এই বীমাকারীর কাছে আপনার এখনও কোনো কেস নেই।'), forget: ['claimNo'], data: { cases: [] } };
    return { say: rows.map((r) => `• ${r.claimNo}: ${stateText(r.status, bn)}${r.approvedPaisa ? ` (${money(r.approvedPaisa, c.lang)})` : ''}${r.visitAt ? t(`, surveyor visit on ${r.visitAt.toISOString().slice(0, 10)}`, `, সার্ভেয়ার ভিজিট ${r.visitAt.toISOString().slice(0, 10)}`) : ''}`).join('\n'), data: { cases: rows }, forget: ['claimNo'] };
  }

  private async price(c: StepContext): Promise<StepResult> {
    const t = L(c.lang), bn = c.lang === 'bn';
    if ((await c.use('read_agreed_prices', { item: c.known.item ?? null })).status !== 'EXECUTED') return stopped(c.lang);
    const all = await this.prices(c), one = all.filter((i) => i.code === c.known.item), rows = one.length ? one : all;
    if (!rows.length) return { say: t('No prices are agreed with you yet. One of our people can help.', 'আপনার সাথে এখনও কোনো দাম ঠিক হয়নি। আমাদের একজন কর্মী সাহায্য করতে পারেন।'), handoff: true, stop: true };
    return { say: rows.map((i) => `• ${bn ? i.nameBn : i.name}: ${money(Number(i.maxPaisa), c.lang)} ${(UNIT[i.unit] ?? [i.unit, i.unit])[bn ? 1 : 0]}`).join('\n'), data: { prices: rows.map((i) => ({ code: i.code, name: i.name, unit: i.unit, maxPaisa: Number(i.maxPaisa) })) }, forget: ['item'] };
  }

  private async visit(c: StepContext): Promise<StepResult> {
    const t = L(c.lang), no = this.no(c), missing = [!no && 'claimNo', !c.known.visitDate && 'visitDate'].filter(Boolean) as string[];
    if (missing.length) return { say: t(`For a surveyor visit I need: ${missing.map((m) => (m === 'claimNo' ? 'the claim number' : 'the date')).join(' and ')}.`, `সার্ভেয়ার ভিজিটের জন্য দরকার: ${missing.map((m) => (m === 'claimNo' ? 'দাবি নম্বর' : 'তারিখ')).join(' ও ')}।`), asked: missing, data: { missing }, stop: true };
    const claim = await c.tx((tx) => tx.claim.findFirst({ where: { tenantId: c.tenantId, claimNo: no, hospitalOrgId: c.user.orgId, kind: 'MOTOR' } }));
    if (!claim) return { say: t(`I cannot find ${no} among your motor cases.`, `আপনার মোটর কেসের মধ্যে ${no} পাইনি।`), forget: ['claimNo'], data: { cases: [] }, stop: true };
    const r = await c.use('schedule_survey_visit', { visitDate: c.known.visitDate }, { subject: { type: 'claim', id: claim.id } });
    if (r.status === 'BLOCKED') return stopped(c.lang);
    return { say: t(`I have asked our claims team for a surveyor visit for ${no} on ${c.known.visitDate}. They will confirm it.`, `${no} এর জন্য ${c.known.visitDate} তারিখে সার্ভেয়ার ভিজিট চেয়ে আমাদের দাবি বিভাগকে জানিয়েছি। তাঁরা নিশ্চিত করবেন।`), data: { requested: r.actionId }, forget: ['claimNo', 'visitDate'] };
  }
}
