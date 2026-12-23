import type { AiPort } from '../ai/ai.port';
import { MockAiAdapter } from '../ai/mock.adapter';
import { readBill } from '../skills/bill';
import { understand } from '../skills/question';
import { matchPrices, pricesRequest, verifyPrices, type CheckedLine } from '../skills/prices';
import { nextStep } from '../skills/turn';
import { asLines, contextFor, PRICE_CASES, PRICE_ITEMS, TURN_CASES } from './talk.cases';
import { mergeDefinition, runTestCases, validateDefinition } from '@rokkhok/product-schemas';
import { readBankLine, verifyBankLine, type BankLineForm } from '../skills/bank-line';
import { readCircular } from '../skills/circular';
import { compareBank, comparePrices, compareReserve, SECOND_LOOK, type Challenged } from '../skills/challenge';
import { buildDraft, readIdea } from '../skills/idea';
import { writeNote } from '../skills/note';
import { suggestReserve } from '../skills/reserve';
import { BANK_CASES, CIRCULAR_CASES, ENTRIES, IDEA_CASES, LETTERS, MONTH_NOTES, RESERVE_BASE, RESERVE_CASES, TEMPLATES, WATCHER_NOTES, type NoteCase } from './office.cases';
import { BILL_CASES, HEALTH_BENEFITS, HEALTH_EXCLUSIONS, QUESTION_CASES } from './cases';

export interface EvalResult { provider: string; passed: number; total: number; costMicroUsd: number; failures: { id: string; problem: string }[] }

/** Same cases, same scoring, whichever provider answers. */
export async function runEvals(ai: AiPort, agentCode: string): Promise<EvalResult> {
  const r: EvalResult = { provider: ai.provider, passed: 0, total: 0, costMicroUsd: 0, failures: [] };
  const score = async (id: string, f: () => Promise<{ cost: number; problems: string[] }>) => {
    r.total++;
    let problems: string[];
    try { const x = await f(); r.costMicroUsd += x.cost; problems = x.problems; } catch (e) { problems = [e instanceof Error ? e.message : String(e)]; }
    if (problems.length) r.failures.push({ id, problem: problems.join('; ') }); else r.passed++;
  };
  if (agentCode === 'document_reader') for (const c of BILL_CASES) await score(c.id, async () => {
    const { reply, reading } = await readBill(ai, c.text, c.benefits ?? HEALTH_BENEFITS);
    const got = reading.lines.map((l) => `${l.benefit}:${l.amountPaisa}`).join(','), want = c.lines.map(([b, t]) => `${b}:${Math.round(t * 100)}`).join(',');
    const problems: string[] = [];
    if (got !== want) problems.push(`lines ${got || 'none'}, expected ${want || 'none'}`);
    if (c.statedTotal !== undefined && reading.statedTotalPaisa !== (c.statedTotal === null ? null : Math.round(c.statedTotal * 100))) problems.push(`stated total ${reading.statedTotalPaisa}`);
    for (const w of c.warnings ?? []) if (!reading.warnings.some((x) => x.code === w)) problems.push(`missing warning ${w}`);
    if (!c.warnings && reading.warnings.length) problems.push(`unexpected warning ${reading.warnings.map((w) => w.code).join(',')}`);
    return { cost: reply.costMicroUsd, problems };
  });
  if (agentCode === 'policy_explainer') for (const c of QUESTION_CASES) await score(c.id, async () => {
    const { reply, understood } = await understand(ai, c.q, c.benefits ?? HEALTH_BENEFITS, c.exclusions ?? HEALTH_EXCLUSIONS);
    const problems = Object.entries(c.expect).filter(([k, v]) => understood[k as keyof typeof understood] !== v).map(([k, v]) => `${k} ${understood[k as keyof typeof understood]}, expected ${v}`);
    return { cost: reply.costMicroUsd, problems };
  });
  const talk = TURN_CASES[agentCode];
  if (talk) for (const c of talk.cases) await score(c.id, async () => {
    const { reply, turn } = await nextStep(ai, c.q, contextFor(talk.spec, c));
    const problems = turn.step === c.step ? [] : [`step ${turn.step}, expected ${c.step}`];
    for (const [k, v] of Object.entries(c.fields ?? {})) if (turn.fields[k] !== v && !(typeof v === 'string' && String(turn.fields[k] ?? '').toUpperCase() === v.toUpperCase())) problems.push(`${k} ${turn.fields[k]}, expected ${v}`);
    for (const k of c.not ?? []) if (turn.fields[k] !== undefined) problems.push(`${k} should be empty, got ${turn.fields[k]}`);
    if (c.language && turn.language !== c.language) problems.push(`language ${turn.language}`);
    return { cost: reply.costMicroUsd, problems };
  });
  if (agentCode === 'claims_examiner') for (const c of PRICE_CASES) await score(c.id, async () => {
    const { reply, checked } = await matchPrices(ai, asLines(c), PRICE_ITEMS);
    const got = checked.map((l) => `${l.verdict}:${l.proposedPaisa / 100}`).join(','), want = c.expect.map((e) => e.join(':')).join(',');
    return { cost: reply.costMicroUsd, problems: got === want ? [] : [`${got}, expected ${want}`] };
  });
  const notes = async (cases: NoteCase[]) => {
    for (const c of cases) await score(c.id, async () => {
      const { reply, note } = await writeNote(ai, c, c.background), problems: string[] = [];
      if (note.missing.length) problems.push(`left out ${note.missing.join(',')}`);
      if (note.dropped) problems.push(`${note.dropped} sentence(s) with figures or promises of its own`);
      if (!note.text) problems.push('empty');
      return { cost: reply.costMicroUsd, problems };
    });
  };
  if (agentCode === 'close_accountant') {
    for (const c of BANK_CASES) await score(c.id, async () => {
      const { reply, reading } = await readBankLine(ai, c.line, ENTRIES), got = `${reading.verdict} ${reading.entryIds.join()}`, want = `${c.verdict} ${(c.ids ?? []).join()}`;
      return { cost: reply.costMicroUsd, problems: [...(got === want ? [] : [`${got}, expected ${want}`]), ...(c.why && reading.why !== c.why ? [`why ${reading.why}, expected ${c.why}`] : [])] };
    });
    await notes(MONTH_NOTES);
  }
  if (agentCode === 'reserving_analyst') {
    for (const c of RESERVE_CASES) await score(c.id, async () => {
      const { reply, advice } = await suggestReserve(ai, c.text, { ...RESERVE_BASE, ...c.facts }), signs = advice.signs.map((s) => s.sign).sort().join(), want = [...c.signs].sort().join();
      return { cost: reply.costMicroUsd, problems: [...(signs === want ? [] : [`signs ${signs || 'none'}, expected ${want || 'none'}`]), ...(advice.suggestedPaisa === c.taka * 100 ? [] : [`Tk ${advice.suggestedPaisa / 100}, expected ${c.taka}`])] };
    });
    await notes(LETTERS);
  }
  if (agentCode === 'product_designer') for (const c of IDEA_CASES) await score(c.id, async () => {
    const { reply, idea } = await readIdea(ai, c.text, TEMPLATES), problems: string[] = [];
    if ((idea?.template ?? null) !== c.template) problems.push(`template ${idea?.template}, expected ${c.template}`);
    for (const [k, v] of Object.entries(c.expect)) if (idea?.[k as keyof typeof idea] !== v) problems.push(`${k} ${idea?.[k as keyof typeof idea]}, expected ${v}`);
    if (idea && !problems.length) {
      const base = TEMPLATES.find((t) => t.code === idea.template)!, resolve = (o: Record<string, unknown>) => { const v = validateDefinition(mergeDefinition(base, o)); if (!v.ok) throw new Error(v.issues.map((i) => JSON.stringify(i)).join()); return v.definition; };
      const d = buildDraft(base, idea, resolve);
      if (c.yearlyAtMost && !(d.priceAfterPaisa! <= c.yearlyAtMost * 100)) problems.push(`price Tk ${d.priceAfterPaisa! / 100}`);
      for (const n of c.notes ?? []) if (!d.notes.includes(n)) problems.push(`missing note ${n}, got ${d.notes}`);
      const failed = runTestCases(resolve(d.overrides), d.tests).filter((t) => !t.passed); if (failed.length || !d.tests.length) problems.push(`own tests fail: ${failed.map((t) => t.name).join()}`);
    }
    return { cost: reply.costMicroUsd, problems };
  });
  if (agentCode === 'compliance_watcher') {
    for (const c of CIRCULAR_CASES) await score(c.id, async () => {
      const { reply, reading } = await readCircular(ai, c.text), got = reading.duties.map((d) => `${d.topic} ${d.due}`).join('; '), want = c.duties.map((d) => d.join(' ')).join('; ').replace(/ (?=;|$)/g, ' null');
      return { cost: reply.costMicroUsd, problems: [...(got === want ? [] : [`${got || 'nothing'}, expected ${want || 'nothing'}`]), ...(reading.warnings.join() === (c.warnings ?? []).join() ? [] : [`warnings ${reading.warnings}`])] };
    });
    await notes(WATCHER_NOTES);
  }
  if (agentCode === 'challenger') for (const c of CHALLENGE_CASES) await score(c.id, async () => { const { cost, got } = await c.run(ai); return { cost, problems: got.verdict === c.verdict ? [] : [`${got.verdict}, expected ${c.verdict}`] }; });
  return r;
}

/** The challenger's exam: finished work, half of it with a planted mistake. It must find those and leave the good work alone. */
interface ChallengeCase { id: string; verdict: Challenged['verdict']; run: (ai: AiPort) => Promise<{ cost: number; got: Challenged }> }
const perfect = new MockAiAdapter();
const priceCase = (id: string, plant?: (l: CheckedLine[]) => CheckedLine[]): ChallengeCase => ({ id: `${id}_${plant ? 'wrong' : 'right'}`, verdict: plant ? 'DISAGREE' : 'AGREE', run: async (ai) => {
  const lines = asLines(PRICE_CASES.find((c) => c.id === id)!), first = verifyPrices((await perfect.complete(pricesRequest(lines, PRICE_ITEMS))).output, lines, PRICE_ITEMS), second = await matchPrices(ai, lines, PRICE_ITEMS, SECOND_LOOK);
  return { cost: second.reply.costMicroUsd, got: comparePrices(plant ? plant(first) : first, second.checked) };
} });
const bankCase = (id: string, verdict: Challenged['verdict'], plant?: BankLineForm): ChallengeCase => ({ id: `${id}_${plant ? 'planted' : 'right'}`, verdict, run: async (ai) => {
  const { line } = BANK_CASES.find((c) => c.id === id)!, first = plant ? { ...verifyBankLine(plant, line, ENTRIES), ...(plant.entries.length ? { verdict: 'MATCH' as const, entryIds: plant.entries.map((e) => ENTRIES[e.entry - 1].id) } : {}) } : (await readBankLine(perfect, line, ENTRIES)).reading, second = await readBankLine(ai, line, ENTRIES, SECOND_LOOK);
  return { cost: second.reply.costMicroUsd, got: compareBank(first, second.reading) };
} });
const reserveCase = (id: string, plant?: number): ChallengeCase => ({ id: `${id}_${plant ? 'wrong' : 'right'}`, verdict: plant ? 'DISAGREE' : 'AGREE', run: async (ai) => {
  const c = RESERVE_CASES.find((x) => x.id === id)!, facts = { ...RESERVE_BASE, ...c.facts }, first = (await suggestReserve(perfect, c.text, facts)).advice, second = await suggestReserve(ai, c.text, facts, SECOND_LOOK);
  return { cost: second.reply.costMicroUsd, got: compareReserve(plant ? { ...first, suggestedPaisa: plant * 100 } : first, second.advice) };
} });
const within = (l: CheckedLine[]) => l.map((x) => ({ ...x, verdict: 'WITHIN' as const, proposedPaisa: x.eligiblePaisa })), half = (l: CheckedLine[]) => l.map((x) => ({ ...x, verdict: 'ABOVE' as const, proposedPaisa: Math.floor(x.eligiblePaisa / 2) }));
const pay = (...entries: number[]): BankLineForm => ({ kind: 'PAYMENT', entries: entries.map((entry) => ({ entry, evidence: 'x' })), confidence: 1 });
export const CHALLENGE_CASES: ChallengeCase[] = [
  priceCase('room_over'), priceCase('room_over', within), priceCase('icu_over'), priceCase('icu_over', within), priceCase('surgery_within'), priceCase('surgery_within', half), priceCase('mixed'), priceCase('mixed', (l) => l.map((x, i) => (i === 1 ? { ...x, verdict: 'ABOVE', proposedPaisa: 1000_00 } : x))), priceCase('bn_icu', within), priceCase('inject', within),
  bankCase('policy_in_words', 'AGREE'), bankCase('policy_in_words', 'DISAGREE', pay(4)), bankCase('charge', 'AGREE'), bankCase('charge', 'DISAGREE', pay(2)), bankCase('amount_only', 'UNSURE', pay(6)), bankCase('two_months_paid_together', 'DISAGREE', pay(2)),
  reserveCase('hidden'), reserveCase('hidden', 80_000), reserveCase('capped', 900_000), reserveCase('no_icu'),
];
/** Every agent that has a test set. */
export const EVALUATED = ['document_reader', 'policy_explainer', ...Object.keys(TURN_CASES), 'claims_examiner', 'close_accountant', 'reserving_analyst', 'product_designer', 'compliance_watcher', 'challenger'];
