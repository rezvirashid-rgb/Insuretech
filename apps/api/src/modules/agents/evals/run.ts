import type { AiPort } from '../ai/ai.port';
import { readBill } from '../skills/bill';
import { understand } from '../skills/question';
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
  return r;
}
