import { checkQuotaShare } from '@rokkhok/kernel';
import { z } from 'zod';
import type { Tx } from '../../platform/prisma/prisma.service';
import { CHART } from './chart';

const bps = z.number().int().min(0).max(10000);
const code = z.string().regex(/^[A-Z0-9_]{2,30}$/);

export const treatySchema = z.object({
  name: z.string().min(3).max(120),
  /** Percent passed on, per line of business. A line that is not here stays with us in full. */
  lines: z.object({ HEALTH: bps.optional(), MOTOR: bps.optional(), CLIMATE: bps.optional() }).strict(),
  commissionBps: bps,
  reinsurers: z.array(z.object({ code, name: z.string().min(2).max(120), shareBps: bps })).min(1).max(12),
}).strict().superRefine((t, ctx) => {
  const lines = Object.values(t.lines).filter((v) => v !== undefined);
  if (!lines.length) ctx.addIssue({ code: 'custom', message: 'The treaty covers no line of business' });
  for (const cedeBps of lines) { const e = checkQuotaShare({ cedeBps, commissionBps: t.commissionBps, reinsurers: t.reinsurers }); if (e) { ctx.addIssue({ code: 'custom', message: e }); break; } }
});
export type Treaty = z.infer<typeof treatySchema>;

const accounts = CHART.map((c) => c.code);
export const layoutSchema = z.object({
  name: z.string().min(3).max(120),
  lines: z.array(z.object({
    code: z.string().regex(/^[A-Z0-9.]{1,10}$/), label: z.string().min(2).max(160), labelBn: z.string().min(2).max(160),
    accounts: z.array(z.string().refine((a) => accounts.includes(a), 'Unknown account')).min(1),
    /** MOVEMENT: what happened in the quarter. BALANCE: where things stood on its last day. */
    measure: z.enum(['MOVEMENT', 'BALANCE']),
    /** CREDIT shows income and debts as positive figures, DEBIT shows costs and property as positive. */
    side: z.enum(['CREDIT', 'DEBIT']), businessLine: z.enum(['HEALTH', 'MOTOR', 'LIFE', 'CLIMATE']).optional(),
  })).min(1).max(60),
}).strict().refine((l) => new Set(l.lines.map((x) => x.code)).size === l.lines.length, 'A line code is used twice');
export type ReturnLayout = z.infer<typeof layoutSchema>;

const paisa = z.number().int().min(1);
export const walletLimitsSchema = z.object({ perPaymentPaisa: paisa, perWalletDayPaisa: paisa, perDayPaisa: paisa }).strict()
  .refine((l) => l.perPaymentPaisa <= l.perWalletDayPaisa && l.perWalletDayPaisa <= l.perDayPaisa, 'One payment fits into the day of a wallet, and that into the day of the company');

/** The most we can lose in one event (ADR-024). Sales stop before any of these is passed. */
/** Cover above a limit, per flood or earthquake (ADR-026). `acceptPaisa` is the loss we are prepared to keep: sales stop before an event could leave us with more. */
export const eventCoverSchema = z.object({
  name: z.string().min(3).max(120), retentionPaisa: paisa, limitPaisa: paisa, monthlyPremiumPaisa: paisa, acceptPaisa: paisa,
  reinsurers: z.array(z.object({ code, name: z.string().min(2).max(120), shareBps: bps })).min(1).max(12),
}).strict().refine((c) => c.reinsurers.reduce((s, r) => s + r.shareBps, 0) === 10000, 'The reinsurers’ shares must add up to 100%');

/** Small payments for lowering a risk (ADR-027). Off until counsel agrees and two people switch them on. */
export const rewardsSchema = z.object({ on: z.boolean(), perRewardPaisa: paisa, perYearPaisa: paisa }).strict();

export const climateCeilingsSchema = z.object({ perAreaPaisa: paisa, perFloodPaisa: paisa, perQuakePaisa: paisa }).strict()
  .refine((c) => c.perAreaPaisa <= c.perFloodPaisa && c.perAreaPaisa <= c.perQuakePaisa, 'One area cannot lose more than the whole event');

/** Signed in advance by two people: how much may be paid for an earthquake before anyone looks, and until when (ADR-025). */
export const quakePlanSchema = z.object({ capPaisa: paisa, until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict();
/** What may be given to covered families who were hit and got nothing. A person decides each one. */
export const helpFundSchema = z.object({ perYearPaisa: paisa, perFamilyPaisa: paisa }).strict()
  .refine((h) => h.perFamilyPaisa <= h.perYearPaisa, 'One family cannot get more than the yearly budget');

/** Rules with a start date that need two signatures (ADR-019). Everything here can be replaced without new code. */
export const SETTINGS = {
  UNREPORTED_CLAIMS: z.object({ HEALTH: bps, MOTOR: bps }).strict(),
  MINIMUM_RESERVE: z.object({ HEALTH: bps, MOTOR: bps }).strict(),
  EXPENSE_LIMIT: z.object({ bps: bps.nullable() }).strict(),
  NON_LIFE_COMMISSION: z.object({ allowed: z.boolean() }).strict(),
  TREATY: treatySchema,
  RETURN_LAYOUT: layoutSchema,
  WALLET_LIMITS: walletLimitsSchema,
  CLIMATE_CEILINGS: climateCeilingsSchema,
  EVENT_COVER: eventCoverSchema,
  REWARDS: rewardsSchema,
  QUAKE_PLAN: quakePlanSchema,
  HELP_FUND: helpFundSchema,
} as const;
export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = z.output<(typeof SETTINGS)[K]>;
export const SETTING_KEYS = Object.keys(SETTINGS) as [SettingKey, ...SettingKey[]];

/** The approved version that applied on a date. Null when nobody has set one. */
export async function settingAt<K extends SettingKey>(tx: Tx, tenantId: string, key: K, at: Date): Promise<{ id: string; versionNo: number; effectiveFrom: Date; value: SettingValue<K> } | null> {
  const s = await tx.datedSetting.findFirst({ where: { tenantId, key, status: 'APPROVED', effectiveFrom: { lte: at } }, orderBy: [{ effectiveFrom: 'desc' }, { versionNo: 'desc' }] });
  return s ? { id: s.id, versionNo: s.versionNo, effectiveFrom: s.effectiveFrom, value: s.value as SettingValue<K> } : null;
}

const L = (code: string, label: string, labelBn: string, accounts: string[], measure: 'MOVEMENT' | 'BALANCE', side: 'CREDIT' | 'DEBIT', businessLine?: 'HEALTH' | 'MOTOR' | 'LIFE' | 'CLIMATE') => ({ code, label, labelBn, accounts, measure, side, ...(businessLine ? { businessLine } : {}) });
/** Invented starting figures for the demo. An accountant, an actuary and a reinsurance broker replace them before real use. */
export const STARTING_SETTINGS: { [K in SettingKey]: { value: SettingValue<K>; reason: string } } = {
  UNREPORTED_CLAIMS: { value: { HEALTH: 800, MOTOR: 1000 }, reason: 'Placeholder until an actuary sets it' },
  MINIMUM_RESERVE: { value: { HEALTH: 10000, MOTOR: 4000 }, reason: 'From press reports of a draft IDRA rule; shown for comparison only, to be confirmed' },
  EXPENSE_LIMIT: { value: { bps: null }, reason: 'Empty until the limit is confirmed with IDRA' },
  NON_LIFE_COMMISSION: { value: { allowed: true }, reason: 'Unchanged until counsel confirms whether brokers and banks may still be paid' },
  TREATY: { value: { name: 'Demo quota share 2026', lines: { HEALTH: 3000, MOTOR: 5000, CLIMATE: 2000 }, commissionBps: 2500, reinsurers: [{ code: 'DEMO_STATE_RE', name: 'Demo State Reinsurer', shareBps: 5000 }, { code: 'DEMO_ASIA_RE', name: 'Demo Asia Re', shareBps: 5000 }] }, reason: 'Invented treaty for the demo' },
  WALLET_LIMITS: { value: { perPaymentPaisa: 50_000_00, perWalletDayPaisa: 100_000_00, perDayPaisa: 50_000_000_00 }, reason: 'Placeholder until the wallet contracts and Bangladesh Bank limits are confirmed' },
  CLIMATE_CEILINGS: { value: { perAreaPaisa: 60_000_000_00, perFloodPaisa: 100_000_000_00, perQuakePaisa: 100_000_000_00 }, reason: 'Placeholder until the cover above a limit is signed and the board accepts the loss we keep' },
  EVENT_COVER: { value: { name: 'Demo flood and quake cover above a limit', retentionPaisa: 2_00_00_000_00, limitPaisa: 8_00_00_000_00, monthlyPremiumPaisa: 1_00_000_00, acceptPaisa: 2_00_00_000_00, reinsurers: [{ code: 'DEMO_EVENT_RE', name: 'Demo Catastrophe Reinsurer', shareBps: 10000 }] }, reason: 'Placeholder until a reinsurance broker places the cover' },
  REWARDS: { value: { on: false, perRewardPaisa: 100_00, perYearPaisa: 5_00_000_00 }, reason: 'Switched off until counsel confirms rewards are not a forbidden rebate' },
  QUAKE_PLAN: { value: { capPaisa: 1_00_00_000_00, until: '2028-12-31' }, reason: 'Placeholder until the board sets what may be paid before anyone looks' },
  HELP_FUND: { value: { perYearPaisa: 10_00_000_00, perFamilyPaisa: 3_000_00 }, reason: 'Placeholder until the board sets the yearly budget' },
  RETURN_LAYOUT: {
    reason: 'Our own layout. The official IDRA form was not found and must replace it',
    value: { name: 'Quarterly summary (our own layout)', lines: [
      L('1.1', 'Premium written, health', 'লিখিত প্রিমিয়াম, স্বাস্থ্য', ['4000'], 'MOVEMENT', 'CREDIT', 'HEALTH'), L('1.2', 'Premium written, motor', 'লিখিত প্রিমিয়াম, মোটর', ['4000'], 'MOVEMENT', 'CREDIT', 'MOTOR'), L('1.3', 'Premium written, life', 'লিখিত প্রিমিয়াম, জীবন', ['4000'], 'MOVEMENT', 'CREDIT', 'LIFE'), L('1.4', 'Premium written, climate', 'লিখিত প্রিমিয়াম, জলবায়ু', ['4000'], 'MOVEMENT', 'CREDIT', 'CLIMATE'),
      L('2.1', 'Premium passed to reinsurers', 'পুনর্বিমাকারীকে দেওয়া প্রিমিয়াম', ['4100'], 'MOVEMENT', 'DEBIT'), L('2.2', 'Earned premium before reinsurance', 'পুনর্বিমার আগে অর্জিত প্রিমিয়াম', ['4000', '4010'], 'MOVEMENT', 'CREDIT'), L('2.3', 'Earned premium after reinsurance', 'পুনর্বিমার পরে অর্জিত প্রিমিয়াম', ['4000', '4010', '4100', '4110'], 'MOVEMENT', 'CREDIT'),
      L('3.1', 'Claims before reinsurance', 'পুনর্বিমার আগে দাবি', ['5000', '5010'], 'MOVEMENT', 'DEBIT'), L('3.2', 'Claims after reinsurance', 'পুনর্বিমার পরে দাবি', ['5000', '5010', '5200', '5210'], 'MOVEMENT', 'DEBIT'),
      L('4.1', 'Commission and running costs', 'কমিশন ও পরিচালন ব্যয়', ['5100', '5110', '5300', '5310', '5320', '5390'], 'MOVEMENT', 'DEBIT'),
      L('5.1', 'Unearned premium held', 'অনর্জিত প্রিমিয়ামের সঞ্চিতি', ['2400'], 'BALANCE', 'CREDIT'), L('5.2', 'Reserve for reported claims', 'জানানো দাবির সঞ্চিতি', ['2320', '2300'], 'BALANCE', 'CREDIT'), L('5.3', 'Reserve for claims not yet reported', 'এখনো না জানানো দাবির সঞ্চিতি', ['2330'], 'BALANCE', 'CREDIT'),
      L('6.1', 'Cash at bank and wallets', 'ব্যাংক ও ওয়ালেটে নগদ', ['1000'], 'BALANCE', 'DEBIT'), L('6.2', 'Due from reinsurers', 'পুনর্বিমাকারীর কাছে পাওনা', ['1320'], 'BALANCE', 'DEBIT'), L('6.3', 'Payable to reinsurers', 'পুনর্বিমাকারীকে প্রদেয়', ['2500'], 'BALANCE', 'CREDIT'),
    ] },
  },
};
