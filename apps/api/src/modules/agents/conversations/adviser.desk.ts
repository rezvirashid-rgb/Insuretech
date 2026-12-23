import { Injectable } from '@nestjs/common';
import type { ProductDefinition, ResolvedCoverage } from '@rokkhok/product-schemas';
import { CatalogService } from '../../products/catalog.service';
import { ADVISER, Desk, L, money, stopped, type StepContext, type StepResult } from './desk';

const LABELS: Record<string, [string, string]> = {
  age: ['your age', 'আপনার বয়স'], vehicleValue: ['the value of the vehicle (for example 20 lakh)', 'গাড়ির মূল্য (যেমন ২০ লাখ)'], vehicleAgeYears: ['how old the vehicle is, in years', 'গাড়িটি কত বছরের পুরোনো'],
  engineCc: ['the engine size in cc', 'ইঞ্জিন কত সিসি'], sumAssured: ['how much life cover you want (for example 20 lakh)', 'কত টাকার জীবন বীমা চান (যেমন ২০ লাখ)'],
};
/** Choices that only shape the first offer. We make them, and always say so. */
const ASSUMED: Record<string, { value: string | number; say: [string, string] }> = {
  plan: { value: 'SILVER', say: ['the Silver plan', 'সিলভার প্ল্যান'] }, termYears: { value: 20, say: ['a 20-year term', '২০ বছর মেয়াদ'] }, vehicleClass: { value: 'CAR', say: ['a car', 'প্রাইভেট কার'] },
};
interface Shown { quoteId: string; productName: string; insurer: string; total: number }
interface Offer { quoteId: string; status: string; name: { en: string; bn?: string }; insurer: { name: string }; premium: { total: number } | null; underwriting: { decision: string } | null; violations?: { message?: { en: string; bn?: string } }[] }

/** Agent 1. It can only repeat what the catalogue returned: there is no path from the model's words to a price or a promise. */
@Injectable()
export class AdviserDesk extends Desk {
  readonly spec = ADVISER;
  readonly help = { en: 'I can compare health, motor and life insurance and explain what each plan covers. Which one are you looking for?', bn: 'আমি স্বাস্থ্য, মোটর ও জীবন বীমা তুলনা করতে পারি এবং কোন প্ল্যানে কী আছে বলতে পারি। কোনটি দরকার?' };
  constructor(private readonly catalog: CatalogService) { super(); }

  handle(step: string, c: StepContext) { return step === 'quote' ? this.quote(c) : this.explain(c); }

  private async quote(c: StepContext): Promise<StepResult> {
    const t = L(c.lang), line = c.known.line as string | undefined;
    if (!line) return { say: t(this.help.en, this.help.bn), asked: ['line'], data: { missing: ['line'] }, stop: true };
    const wanted = (await this.catalog.inputs(line)).filter((f) => ADVISER.fields.some((x) => x.key === f.key));
    const input: Record<string, unknown> = {}, missing: string[] = [], assumed: [string, string][] = [];
    for (const f of wanted) {
      const v = c.known[f.key];
      if (v !== undefined) input[f.key] = f.type === 'boolean' ? v === 'yes' : v;
      else if (f.required && ASSUMED[f.key]) { input[f.key] = ASSUMED[f.key].value; assumed.push(ASSUMED[f.key].say); }
      else if (f.required && f.default === undefined) missing.push(f.key);
    }
    if (missing.length) {
      const list = missing.map((k) => (LABELS[k] ?? [k, k])[c.lang === 'bn' ? 1 : 0]).join(', ');
      return { say: t(`To compare prices I still need: ${list}.`, `দাম তুলনা করতে আমার আরও দরকার: ${list}।`), asked: missing, data: { line, missing }, stop: true };
    }
    if ((await c.use('quote_catalogue', { line, input })).status !== 'EXECUTED') return stopped(c.lang);
    const all = (await this.catalog.quote(line, input, c.user.userId)) as Offer[], ok = all.filter((r) => r.status === 'OK' && r.premium).slice(0, 3);
    if (!ok.length) {
      const why = [...new Set(all.flatMap((r) => (r.violations ?? []).map((v) => (c.lang === 'bn' ? v.message?.bn ?? v.message?.en : v.message?.en)).filter(Boolean)))].slice(0, 2).join(' ');
      return { say: t(`No product in our catalogue fits. ${why} One of our people can look at this with you.`, `আমাদের তালিকায় মানানসই পণ্য নেই। ${why} আমাদের একজন কর্মী আপনাকে সাহায্য করতে পারেন।`), data: { line, quotes: [] }, handoff: true, stop: true };
    }
    const quotes: Shown[] = ok.map((r) => ({ quoteId: r.quoteId, productName: r.name.en, insurer: r.insurer.name, total: r.premium!.total }));
    const rows = ok.map((r, i) => `${i + 1}. ${c.lang === 'bn' ? r.name.bn ?? r.name.en : r.name.en} (${r.insurer.name}): ${money(r.premium!.total, c.lang)}${r.underwriting?.decision === 'REFER' ? t(', after a check by an underwriter', ', আন্ডাররাইটারের যাচাইয়ের পর') : ''}`);
    const guess = assumed.length ? t(` I assumed ${assumed.map((x) => x[0]).join(' and ')}; tell me if you want something else.`, ` আমি ${assumed.map((x) => x[1]).join(' ও ')} ধরে নিয়েছি; অন্য কিছু চাইলে বলুন।`) : '';
    return {
      say: t(`From our live catalogue, price for one year:\n${rows.join('\n')}\n${guess.trim()} Ask me what a plan covers, or open a quote to buy.`, `আমাদের তালিকা থেকে, এক বছরের দাম:\n${rows.join('\n')}\n${guess.trim()} কোন প্ল্যানে কী আছে জিজ্ঞেস করুন, অথবা কোটেশন খুলে কিনুন।`),
      data: { line, quotes, assumed: assumed.map((x) => x[0]) }, memo: { quotes },
    };
  }

  private async explain(c: StepContext): Promise<StepResult> {
    const t = L(c.lang), shown = (c.memo.quotes ?? []) as Shown[];
    if (!shown.length) { // nothing priced yet, so there is nothing to explain: price first, then explain
      const r = await this.quote(c); if (r.stop) return r;
      const e = await this.explain({ ...c, memo: { ...c.memo, ...r.memo } });
      return { ...e, say: `${r.say}\n\n${e.say}`, data: { ...r.data, ...e.data }, memo: r.memo };
    }
    const n = Number(c.known.product ?? 1), pick = shown[n - 1] ?? shown[0];
    if ((await c.use('explain_cover', { quoteId: pick.quoteId })).status !== 'EXECUTED') return stopped(c.lang);
    const q = await this.catalog.quoted(pick.quoteId);
    if (!q) return stopped(c.lang);
    const l = (x: { en: string; bn?: string }) => (c.lang === 'bn' ? x.bn ?? x.en : x.en), tk = (p: number) => money(p, c.lang), d = q.definition as ProductDefinition;
    const cover = (q.coverages as ResolvedCoverage[]).map((x) => `• ${l(x.name)}: ${[x.limit !== null ? t(`up to ${tk(x.limit)}`, `সর্বোচ্চ ${tk(x.limit)}`) : t('covered', 'আওতায়'), x.waitingDays ? t(`starts after ${x.waitingDays} days`, `${x.waitingDays} দিন পর শুরু`) : '', x.coPayPct ? t(`you pay ${x.coPayPct}%`, `${x.coPayPct}% আপনি দেবেন`) : '', x.deductible ? t(`you pay the first ${tk(x.deductible)}`, `প্রথম ${tk(x.deductible)} আপনি দেবেন`) : ''].filter(Boolean).join(', ')}`);
    return {
      say: `${l(d.name)}\n${t('Covered:', 'যা আছে:')}\n${cover.join('\n')}\n${t('Not covered:', 'যা নেই:')}\n${d.exclusions.map((x) => `• ${l(x.text)}`).join('\n')}\n${t('To test your own situation, use "Would I be paid?" on the quote.', 'নিজের অবস্থা যাচাই করতে কোটেশনে "আমি কি টাকা পাব?" ব্যবহার করুন।')}`,
      data: { explained: pick.quoteId }, forget: ['product'],
    };
  }
}
