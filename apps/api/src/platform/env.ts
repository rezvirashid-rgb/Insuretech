import { z } from 'zod';

const schema = z.object({
  DATABASE_URL: z.string().url(),
  DATABASE_URL_OWNER: z.string().url().optional(),
  JWT_SECRET: z.string().min(8),
  API_PORT: z.coerce.number().default(4000),
  DEMO_MODE: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  DEMO_FIXED_OTP: z.string().regex(/^\d{6}$/).optional(),
  PAYMENT_WEBHOOK_SECRET: z.string().min(8).default('dev-webhook-secret'),
  /** The insurer whose AI staff answer a visitor who has no policy yet. */
  HOUSE_INSURER: z.string().default('ALPHA'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),
});
export type Env = z.infer<typeof schema>;

let cached: Env | undefined;
export function env(): Env {
  if (!cached) {
    const parsed = schema.safeParse(process.env);
    if (!parsed.success) throw new Error('Invalid environment: ' + JSON.stringify(parsed.error.flatten().fieldErrors));
    if (parsed.data.DEMO_FIXED_OTP && !parsed.data.DEMO_MODE) {
      throw new Error('DEMO_FIXED_OTP requires DEMO_MODE=true');
    }
    cached = parsed.data;
  }
  return cached;
}
/** For tests that mutate process.env. */
export function resetEnvCache() { cached = undefined; }
