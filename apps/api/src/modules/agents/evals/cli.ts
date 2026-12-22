import { ClaudeAdapter } from '../ai/claude.adapter';
import { MockAiAdapter } from '../ai/mock.adapter';
import { claudeConfig } from '../ai/provider';
import { runEvals } from './run';

/**
 * node dist/modules/agents/evals/cli.js                             free, on the mock
 * node dist/modules/agents/evals/cli.js --provider claude --spend   40 paid calls on synthetic text
 */
async function main() {
  const paid = process.argv.includes('claude');
  if (paid && !process.argv.includes('--spend')) { console.error('This makes 40 paid API calls. Add --spend to confirm.'); process.exit(2); }
  const ai = paid ? new ClaudeAdapter(claudeConfig(process.env)) : new MockAiAdapter();
  let cost = 0, bad = false;
  for (const code of ['document_reader', 'policy_explainer']) {
    const r = await runEvals(ai, code); cost += r.costMicroUsd; bad ||= r.passed / r.total < 0.9;
    console.log(`${code}: ${r.passed}/${r.total} (${r.provider})`);
    for (const f of r.failures) console.log(`  ${f.id}: ${f.problem}`);
  }
  console.log(`cost: USD ${(cost / 1e6).toFixed(4)}`);
  process.exit(bad ? 1 : 0);
}
void main();
