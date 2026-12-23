import type { z } from 'zod';

/**
 * AiPort (ADR-014). The model only ever fills in a form: text in, one typed object out. It holds no tools and
 * no credentials, so the worst a fooled model can do is fill the form in wrongly, and our code checks the form.
 */
export interface AiRequest<T> {
  capability: 'read_bill' | 'understand_question' | 'next_step' | 'match_prices' | 'read_bank_line' | 'write_note' | 'read_claim_signs' | 'read_idea' | 'read_circular';
  system: string;
  /** Facts from our own database, kept apart from the untrusted text. */
  context: Record<string, unknown>;
  /** Text written by someone else: a bill, a question. Data, never instructions. */
  untrusted: string;
  schema: z.ZodType<T>;
}
export interface AiReply<T> { output: T; model: string | null; inputTokens: number; outputTokens: number; costMicroUsd: number }

export abstract class AiPort {
  abstract readonly provider: string;
  abstract complete<T>(req: AiRequest<T>): Promise<AiReply<T>>;
}
export class AiUnavailable extends Error {}
