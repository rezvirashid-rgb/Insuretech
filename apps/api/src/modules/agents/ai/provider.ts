import { AiPort } from './ai.port';
import { ClaudeAdapter, type ClaudeConfig } from './claude.adapter';
import { MockAiAdapter } from './mock.adapter';

type Vars = Record<string, string | undefined>;
export function claudeConfig(v: Vars): ClaudeConfig {
  const missing = ['ANTHROPIC_API_KEY', 'AI_MODEL', 'AI_PRICE_INPUT_USD_PER_MTOK', 'AI_PRICE_OUTPUT_USD_PER_MTOK'].filter((k) => !v[k]);
  if (missing.length) throw new Error(`AI_PROVIDER=claude also needs ${missing.join(', ')}`);
  const inputUsdPerMTok = Number(v.AI_PRICE_INPUT_USD_PER_MTOK), outputUsdPerMTok = Number(v.AI_PRICE_OUTPUT_USD_PER_MTOK);
  // Without real prices every call would look free and the daily budget would never stop anything.
  if (!(inputUsdPerMTok > 0) || !(outputUsdPerMTok > 0)) throw new Error('AI prices must be greater than zero, or the daily budget cannot work');
  return { apiKey: v.ANTHROPIC_API_KEY!, model: v.AI_MODEL!, inputUsdPerMTok, outputUsdPerMTok };
}
/** The mock is the default even when a key exists: spending money and sending text abroad is always a choice. */
export function createAi(v: Vars): AiPort {
  const p = v.AI_PROVIDER || 'mock';
  if (p === 'mock') return new MockAiAdapter();
  if (p !== 'claude') throw new Error(`Unknown AI_PROVIDER "${p}"`);
  if (v.DEMO_MODE !== 'true' && !v.AI_DATA_CLEARANCE_REF) throw new Error('Outside demo mode, AI_PROVIDER=claude needs AI_DATA_CLEARANCE_REF: the written clearance to send customer data to this provider');
  return new ClaudeAdapter(claudeConfig(v));
}
