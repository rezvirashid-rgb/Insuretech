import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { AiPort, AiUnavailable, type AiReply, type AiRequest } from './ai.port';

export interface ClaudeConfig { apiKey: string; model: string; inputUsdPerMTok: number; outputUsdPerMTok: number }
const asText = (s: string) => s.replace(/<(\/?)untrusted_text/gi, '<$1 untrusted_text');

/** Claude through the official SDK, with structured output. Model and prices come from the environment. */
export class ClaudeAdapter extends AiPort {
  readonly provider = 'claude';
  private readonly client: Anthropic;
  constructor(private readonly cfg: ClaudeConfig, client?: Anthropic) { super(); this.client = client ?? new Anthropic({ apiKey: cfg.apiKey, timeout: 60_000, maxRetries: 2 }); }

  async complete<T>(req: AiRequest<T>): Promise<AiReply<T>> {
    let r;
    try {
      r = await this.client.messages.parse({
        model: this.cfg.model, max_tokens: 16000, system: req.system,
        output_config: { effort: 'medium', format: zodOutputFormat(req.schema) },
        messages: [{ role: 'user', content: `<context>\n${JSON.stringify(req.context)}\n</context>\n<untrusted_text>\n${asText(req.untrusted)}\n</untrusted_text>` }],
      });
    } catch (e) {
      if (e instanceof Anthropic.APIError) throw new AiUnavailable(`AI provider error ${e.status ?? 'network'}`);
      throw new AiUnavailable('AI reply could not be read');
    }
    // Refused, cut off or off-schema: there is no answer, so a person takes over.
    if (r.stop_reason !== 'end_turn' || r.parsed_output === null || r.parsed_output === undefined) throw new AiUnavailable(`AI gave no usable answer (${r.stop_reason})`);
    const u = r.usage, inTok = u.input_tokens + 1.25 * (u.cache_creation_input_tokens ?? 0) + 0.1 * (u.cache_read_input_tokens ?? 0);
    return {
      output: r.parsed_output as T, model: r.model, inputTokens: u.input_tokens + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0), outputTokens: u.output_tokens,
      costMicroUsd: Math.ceil(inTok * this.cfg.inputUsdPerMTok + u.output_tokens * this.cfg.outputUsdPerMTok), // USD per million tokens = micro-USD per token
    };
  }
}
