import { resolveCoverages } from './engine';
import type { ProductDefinition } from './schema';

/**
 * Policy wording written from the rules, never the other way round (ADR-018). The claims engine and this text read
 * the same definition, so the document cannot promise something the engine does not do.
 */
export interface Text { en: string; bn: string }
export interface Clause { ref: string; text: Text }
export interface Section { id: 'COVER' | 'EXCLUSIONS' | 'WHO' | 'PAYMENT' | 'CHANGES' | 'CLAIMS' | 'RIGHTS'; title: Text; clauses: Clause[] }
export interface Wording { code: string; name: Text; insured: Clause[]; sections: Section[] }

const bnDigits = (s: string) => s.replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);
const group = (n: number) => { const s = String(Math.floor(n)); return s.length > 3 ? `${s.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${s.slice(-3)}` : s; };
const tk = (paisa: number): Text => { const f = paisa % 100 ? `.${String(paisa % 100).padStart(2, '0')}` : ''; return { en: `Tk ${group(paisa / 100)}${f}`, bn: `${bnDigits(group(paisa / 100) + f)} টাকা` }; };
const num = (n: number): Text => ({ en: String(n), bn: bnDigits(String(n)) });
const both = (x: { en: string; bn?: string }): Text => ({ en: x.en, bn: x.bn ?? x.en });
const say = (en: string, bn: string): Text => ({ en, bn });
const join = (parts: Text[], sep = ' '): Text => ({ en: parts.map((p) => p.en).filter(Boolean).join(sep), bn: parts.map((p) => p.bn).filter(Boolean).join(sep) });

const FREQ: Record<string, Text> = { SINGLE: say('once', 'একবারে'), ANNUAL: say('once a year', 'বছরে একবার'), SEMI_ANNUAL: say('every 6 months', 'প্রতি ৬ মাসে'), QUARTERLY: say('every 3 months', 'প্রতি ৩ মাসে'), MONTHLY: say('every month', 'প্রতি মাসে') };
const DOC: Record<string, Text> = {
  CLAIM_FORM: say('claim details', 'দাবির তথ্য'), DISCHARGE_SUMMARY: say('discharge summary', 'ছাড়পত্র'), FINAL_BILL: say('final bill', 'চূড়ান্ত বিল'), PRESCRIPTIONS: say('prescriptions', 'প্রেসক্রিপশন'), INVESTIGATION_REPORTS: say('test reports', 'পরীক্ষার রিপোর্ট'),
  POLICE_REPORT: say('police report', 'পুলিশ রিপোর্ট'), DEATH_CERTIFICATE: say('death certificate', 'মৃত্যু সনদ'), NOMINEE_NID: say('nominee’s NID', 'নমিনির এনআইডি'), POLICY_DOCUMENT: say('policy document', 'পলিসি দলিল'),
};
const doc = (d: string): Text => { const plain = d.toLowerCase().replace(/_/g, ' '); return DOC[d] ?? { en: plain, bn: plain }; };

/** How a fixed climate payment works, from the same rules the code uses to decide (ADR-024). */
function climateClauses(d: Extract<ProductDefinition, { line: 'CLIMATE' }>): Clause[] {
  const c = d.climate, wait = num(c.waitingDays), flood = c.danger === 'FLOOD', shown = (v: number) => num(flood ? v / 100 : v / 10), unit = flood ? say('metres', 'মিটার') : say('points of shaking', 'কম্পন মাত্রা');
  const areas = d.inputs.find((i) => i.key === c.areaInput)?.options ?? [];
  return [
    { ref: 'NO_FORM', text: say('You do not need to claim. We compare measurements with the line and pay everyone in the area.', 'আপনাকে দাবি করতে হবে না। আমরা পরিমাপ সীমার সঙ্গে মিলিয়ে এলাকার সবাইকে টাকা দিই।') },
    { ref: 'WAITING', text: say(`Cover starts ${wait.en} days after you pay${flood ? ', or on the first day of the season if that is later' : ''}.`, `টাকা দেওয়ার ${wait.bn} দিন পর কভার শুরু হয়${flood ? ', অথবা মৌসুমের প্রথম দিন, যেটি পরে' : ''}।`) },
    ...c.stages.map((s): Clause => { const n = both(s.name), p = num(s.sharePct); return { ref: `STAGE.${s.code}`, text: say(`${n.en}: ${p.en}% of the amount.`, `${n.bn}: টাকার ${p.bn}%।`) }; }),
    ...c.areas.map((a): Clause => { const o = areas.find((x) => x.value === a.code), n = o ? both(o.label) : { en: a.code, bn: a.code }, l = shown(a.lines[c.stages[0].code]), y = num(a.history.years), k = num(a.history.crossed); return { ref: `LINE.${a.code}`, text: say(`${n.en}: the line is ${l.en} ${unit.en}. It was crossed in ${k.en} of the last ${y.en} years.`, `${n.bn}: সীমা ${l.bn} ${unit.bn}। গত ${y.bn} বছরে ${k.bn} বছর পার হয়েছে।`) }; }),
    { ref: 'BASIS_RISK', text: say('You can have damage and get nothing if the measurement stays below the line. You can also be paid without damage.', 'পরিমাপ সীমার নিচে থাকলে ক্ষতি হলেও টাকা না পেতে পারেন। আবার ক্ষতি না হলেও টাকা পেতে পারেন।') },
    { ref: 'ONCE', text: say('Each part is paid once for each event. We never take a payment back because a measurement was corrected later.', 'প্রতিটি ঘটনায় প্রতিটি অংশ একবার দেওয়া হয়। পরে পরিমাপ সংশোধন হলেও আমরা টাকা ফেরত নিই না।') },
  ];
}

/** `input` is what this customer chose. Without it, limits are listed for every option, as in a brochure. */
export function wording(d: ProductDefinition, input?: Record<string, unknown>): Wording {
  const cover: Clause[] = d.coverages.flatMap((c): Clause[] => {
    const name = both(c.name), field = c.limitBy && d.inputs.find((i) => i.key === c.limitBy!.input);
    let limit: Text;
    if (input) { const l = resolveCoverages([c], input)[0].limit; limit = l === null ? say('no fixed limit', 'নির্দিষ্ট সীমা নেই') : join([say('up to', 'সর্বোচ্চ'), tk(l)]); }
    else if (c.limitBy) limit = join([say('up to', 'সর্বোচ্চ'), join(Object.entries(c.limitBy.values).map(([k, l]) => { const o = field?.options?.find((x) => x.value === k), n = o ? both(o.label) : { en: k, bn: k }, t = tk(l); return { en: `${t.en} (${n.en})`, bn: `${t.bn} (${n.bn})` }; }), ', ')]);
    else if (c.limitFromInput) { const f = d.inputs.find((i) => i.key === c.limitFromInput), n = f ? both(f.label) : { en: c.limitFromInput, bn: c.limitFromInput }; limit = { en: `up to the ${n.en.toLowerCase()} you choose`, bn: `আপনার বেছে নেওয়া ${n.bn} পর্যন্ত` }; }
    else limit = c.limit === null || c.limit === undefined ? say('no fixed limit', 'নির্দিষ্ট সীমা নেই') : join([say('up to', 'সর্বোচ্চ'), tk(c.limit)]);
    const per = d.line === 'LIFE' ? say('', '') : d.line === 'CLIMATE' ? say('for one event', 'একটি ঘটনায়') : d.line === 'HEALTH' && d.health.segment === 'GROUP' ? say('for each employee in a policy year', 'প্রতি কর্মীর জন্য এক পলিসি বছরে') : say('in a policy year', 'এক পলিসি বছরে');
    const out: Clause[] = [{ ref: c.code, text: { en: `${name.en}${c.optional ? ' (optional)' : ''}: ${[limit.en, per.en].filter(Boolean).join(' ')}.`, bn: `${name.bn}${c.optional ? ' (ঐচ্ছিক)' : ''}: ${[per.bn, limit.bn].filter(Boolean).join(' ')}।` } }];
    if (c.waitingDays) { const n = num(c.waitingDays); out.push({ ref: `${c.code}.WAITING`, text: say(`${name.en} starts ${n.en} days after your cover begins. If you raise your limit later, the extra part has its own ${n.en} days.`, `${name.bn} আপনার কভার শুরুর ${n.bn} দিন পর থেকে কার্যকর। পরে সীমা বাড়ালে বাড়তি অংশের জন্যও ${n.bn} দিন অপেক্ষা করতে হবে।`) }); }
    if (c.deductible) { const x = tk(c.deductible); out.push({ ref: `${c.code}.DEDUCTIBLE`, text: say(`You pay the first ${x.en} of each claim under ${name.en}.`, `${name.bn} এর প্রতিটি দাবিতে প্রথম ${x.bn} আপনি দেবেন।`) }); }
    if (c.coPayPct) { const x = num(c.coPayPct); out.push({ ref: `${c.code}.COPAY`, text: say(`You pay ${x.en}% of the cost under ${name.en}.`, `${name.bn} এর খরচের ${x.bn}% আপনি দেবেন।`) }); }
    for (const s of c.subLimits) { const x = tk(s.limit), n = both(s.name); out.push({ ref: `${c.code}.${s.code}`, text: { en: `Within this, ${n.en.charAt(0).toLowerCase()}${n.en.slice(1)}: up to ${x.en}.`, bn: `এর মধ্যে ${n.bn}: সর্বোচ্চ ${x.bn}।` } }); }
    return out;
  });
  const l = d.lifecycle, grace = num(l.graceDays), look = num(l.freeLookDays), often = { en: l.paymentFrequencies.map((f) => FREQ[f].en).join(' or '), bn: l.paymentFrequencies.map((f) => FREQ[f].bn).join(' বা ') };
  const instalments = l.paymentFrequencies.some((f) => !['ANNUAL', 'SINGLE'].includes(f));
  const docs = join(d.documents.claim.map(doc), ', ');
  const sections: Section[] = [
    { id: 'COVER', title: say('What we pay for', 'আমরা কীসের টাকা দিই'), clauses: cover },
    { id: 'EXCLUSIONS', title: say('What we do not pay for', 'আমরা কীসের টাকা দিই না'), clauses: d.exclusions.map((x) => ({ ref: x.code, text: both(x.text) })) },
    { id: 'WHO', title: say('Who can buy this', 'কে কিনতে পারেন'), clauses: [
      ...d.eligibility.map((r) => ({ ref: r.id, text: both(r.message) })),
      ...d.underwriting.rules.filter((r) => r.decision !== 'ACCEPT').map((r) => ({ ref: r.id, text: both(r.reason) })),
    ] },
    { id: 'PAYMENT', title: say('Paying', 'প্রিমিয়াম'), clauses: [
      { ref: 'FREQUENCY', text: say(`You can pay ${often.en}.${instalments ? ' Instalments are equal parts of the yearly price, with no extra charge.' : ''}`, `আপনি ${often.bn} টাকা দিতে পারেন।${instalments ? ' কিস্তি বছরের দামের সমান ভাগ, বাড়তি খরচ নেই।' : ''}`) },
      ...(instalments ? [{ ref: 'GRACE', text: say(`If you miss an instalment, your cover goes on for ${grace.en} days. If it is still unpaid then, the policy ends.`, `কিস্তি বাদ পড়লে আপনার কভার আরও ${grace.bn} দিন চালু থাকে। তারপরও না দিলে পলিসি শেষ হয়ে যায়।`) }] : []),
      ...(l.freeLookDays ? [{ ref: 'FREE_LOOK', text: say(`You can cancel within ${look.en} days of buying and get your money back, unless you have made a claim.`, `কেনার ${look.bn} দিনের মধ্যে বাতিল করে টাকা ফেরত নিতে পারেন, যদি কোনো দাবি না করে থাকেন।`) }] : []),
      { ref: 'RENEWAL', text: l.renewable ? say('You can renew each year at the price that applies then.', 'প্রতি বছর তখনকার দামে নবায়ন করতে পারেন।') : say('This policy ends with its term and is not renewed.', 'মেয়াদ শেষে এই পলিসি শেষ হয়, নবায়ন হয় না।') },
    ] },
    ...(d.line === 'HEALTH' ? [{ id: 'CHANGES' as const, title: say('Changing your cover', 'কভার পরিবর্তন'), clauses: [
      { ref: 'INCREASE', text: say('More cover costs extra for the days left in the year and starts when you pay.', 'কভার বাড়ালে বছরের বাকি দিনের জন্য বাড়তি দাম দিতে হয় এবং টাকা দিলে শুরু হয়।') },
      { ref: 'DECREASE', text: say('Less cover first lowers your later instalments; the rest is refunded. This is not possible after a claim in the same year.', 'কভার কমালে আগে পরের কিস্তি কমে; বাকি টাকা ফেরত দেওয়া হয়। একই বছরে দাবি করলে এটি সম্ভব নয়।') },
    ] }] : []),
    { id: 'CLAIMS', title: say('Making a claim', 'দাবি করা'), clauses: [
      ...(d.line === 'CLIMATE' ? climateClauses(d) : [{ ref: 'DAY_OF_LOSS', text: say('We use the cover you had on the day it happened.', 'যেদিন ঘটনা ঘটেছে সেদিনের কভার অনুযায়ী হিসাব হয়।') },]),
      ...(d.documents.claim.length ? [{ ref: 'DOCUMENTS', text: say(`We may ask for: ${docs.en}.`, `আমরা চাইতে পারি: ${docs.bn}।`) }] : []),
    ] },
    { id: 'RIGHTS', title: say('Your rights', 'আপনার অধিকার'), clauses: [
      { ref: 'PERSON_DECIDES', text: say('Only a person can turn down a claim, and you will be told why.', 'শুধু একজন মানুষ দাবি নাকচ করতে পারেন, এবং কারণ আপনাকে জানানো হবে।') },
      { ref: 'COMPLAINT', text: say('If you disagree, you can complain in the app, and then to the insurance regulator.', 'একমত না হলে অ্যাপে অভিযোগ করতে পারেন, এরপর বীমা নিয়ন্ত্রকের কাছে।') },
    ] },
  ];
  const insured: Clause[] = !input ? [] : d.inputs.filter((f) => input[f.key] !== undefined).map((f) => {
    const x = input[f.key], n = both(f.label), o = f.options?.find((y) => y.value === x);
    const val = o ? both(o.label) : typeof x === 'boolean' ? (x ? say('Yes', 'হ্যাঁ') : say('No', 'না')) : f.type === 'money' ? tk(Number(x)) : { en: String(x), bn: bnDigits(String(x)) };
    return { ref: f.key, text: { en: `${n.en}: ${val.en}`, bn: `${n.bn}: ${val.bn}` } };
  });
  return { code: d.code, name: both(d.name), insured, sections: sections.filter((s) => s.clauses.length) };
}
