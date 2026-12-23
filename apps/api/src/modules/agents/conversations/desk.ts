import type { AuthContext } from '../../../platform/http/auth-context';
import type { Tx } from '../../../platform/prisma/prisma.service';
import { formatTaka } from '@rokkhok/shared';
import { taka } from '../../billing/helpers';
import type { FieldSpec, Known, StepSpec } from '../skills/turn';
import type { ActResult } from '../runtime.service';

/** What a desk knows while it carries out one step. `use` is the only way to a tool, and always passes the limit check. */
export interface StepContext {
  user: AuthContext; tenantId: string; now: Date; cid: string; lang: 'en' | 'bn'; conversationId: string; known: Known; memo: Record<string, unknown>;
  use: (tool: string, input: unknown, o?: { amountPaisa?: number; subject?: { type: string; id: string } }) => Promise<ActResult>;
  tx: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
}
/** `say` is always worded by our own templates from what the tools returned. */
export interface StepResult { say: string; data?: Record<string, unknown>; asked?: string[]; memo?: Record<string, unknown>; forget?: string[]; handoff?: boolean; stop?: boolean }
export interface DeskSpec { code: string; steps: StepSpec[]; fields: FieldSpec[] }
export abstract class Desk {
  abstract readonly spec: DeskSpec;
  abstract readonly help: { en: string; bn: string };
  /** Choices that depend on the person, such as their policies. */
  async options(_c: StepContext): Promise<Record<string, { value: string; label: string }[]>> { return {}; }
  abstract handle(step: string, c: StepContext): Promise<StepResult>;
}
export const L = (lang: 'en' | 'bn') => (en: string, bn: string) => (lang === 'bn' ? bn : en);
export const money = (paisa: number, lang: 'en' | 'bn') => (lang === 'bn' ? formatTaka(paisa, 'bn') : taka(paisa));
export const stopped = (lang: 'en' | 'bn'): StepResult => ({ say: L(lang)('I am not allowed to do this right now, so I have asked one of our people to take over here.', 'আমি এখন এটি করতে পারছি না, তাই আমাদের একজন কর্মীকে জানিয়েছি। তিনি এখানেই উত্তর দেবেন।'), handoff: true, stop: true });

const LINES = [{ value: 'HEALTH', label: 'Health or hospital insurance' }, { value: 'MOTOR', label: 'Car or motorbike insurance' }, { value: 'LIFE', label: 'Life insurance' }];
export const ADVISER: DeskSpec = {
  code: 'adviser',
  steps: [
    { name: 'quote', when: 'They want insurance, a price, or have given or changed facts for a price' },
    { name: 'explain_product', when: 'They ask what a plan covers, its limits, waiting periods or exclusions' },
  ],
  fields: [
    { key: 'line', about: 'Kind of insurance', type: 'choice', options: LINES }, { key: 'age', about: 'Age in years', type: 'number' },
    { key: 'plan', about: 'Health plan', type: 'choice', options: [{ value: 'BRONZE', label: 'Bronze, the cheapest' }, { value: 'SILVER', label: 'Silver' }, { value: 'GOLD', label: 'Gold, the highest limit' }] },
    { key: 'spouse', about: 'Include husband or wife', type: 'choice', options: [{ value: 'yes', label: 'Include' }, { value: 'no', label: 'Leave out' }] }, { key: 'children', about: 'Number of children to include', type: 'number' },
    { key: 'smoker', about: 'Smokes', type: 'choice', options: [{ value: 'yes', label: 'Smokes' }, { value: 'no', label: 'Does not smoke' }] },
    { key: 'vehicleClass', about: 'Kind of vehicle', type: 'choice', options: [{ value: 'CAR', label: 'Car' }, { value: 'MOTORBIKE', label: 'Motorbike' }] }, { key: 'vehicleValue', about: 'Value of the vehicle', type: 'money' },
    { key: 'vehicleAgeYears', about: 'Age of the vehicle in years', type: 'number' }, { key: 'engineCc', about: 'Engine size in cc', type: 'number' },
    { key: 'sumAssured', about: 'Life cover amount', type: 'money' }, { key: 'termYears', about: 'Years of life cover', type: 'number' },
    { key: 'product', about: 'Number of the plan in the last list', type: 'number' },
  ],
};
export const CONCIERGE: DeskSpec = {
  code: 'claim_concierge',
  steps: [
    { name: 'open_claim', when: 'They want to make a claim, describe an illness, hospital stay, accident or loss, or answer a question about one' },
    { name: 'claim_status', when: 'They ask about an existing claim, what is missing, or when they will be paid' },
  ],
  fields: [
    { key: 'kind', about: 'What the claim is for', type: 'choice', options: [{ value: 'HEALTH', label: 'Illness or hospital' }, { value: 'MOTOR', label: 'Vehicle accident, theft or damage' }] },
    { key: 'what', about: 'What happened or the illness', type: 'text' }, { key: 'lossDate', about: 'Date of admission or accident', type: 'date' },
    { key: 'hospital', about: 'Name of the hospital', type: 'text' }, { key: 'amount', about: 'Total of the hospital bill', type: 'money' },
    { key: 'policy', about: 'Which policy', type: 'choice', options: [] }, { key: 'confirm', about: 'Yes or no to "Shall I open this claim?"', type: 'yesno' },
    { key: 'claimNo', about: 'Claim number', type: 'text' },
  ],
};
export const PARTNER: DeskSpec = {
  code: 'partner_desk',
  steps: [
    { name: 'case_status', when: 'They ask about the state or payment of a case, claim or pre-approval' },
    { name: 'agreed_price', when: 'They ask what price is agreed for a service' },
    { name: 'propose_visit', when: 'They want a surveyor to come and look at a vehicle' },
  ],
  fields: [
    { key: 'claimNo', about: 'Claim number', type: 'text' }, { key: 'item', about: 'Service in the price list', type: 'choice', options: [] },
    { key: 'visitDate', about: 'Date for the surveyor visit', type: 'date', future: true },
  ],
};
/** The phone line. Areas are chosen by name; numbers that matter are typed on the keypad. */
export const VOICE: DeskSpec = {
  code: 'voice_guide',
  steps: [
    { name: 'price', when: 'They ask what flood cover costs' },
    { name: 'covered', when: 'They ask what cover they have or whether something is covered' },
    { name: 'open_claim', when: 'They describe an illness, hospital stay, accident or damage, or want to make a claim' },
    { name: 'money', when: 'They ask where their money is, or about a claim or payment' },
    { name: 'buy', when: 'They want to buy cover' },
  ],
  fields: [
    { key: 'area', about: 'River area', type: 'choice', options: [{ value: 'CHAR_SONALI', label: 'Char Sonali' }, { value: 'NODIPUR', label: 'Nodipur' }] },
    { key: 'kind', about: 'What the claim is for', type: 'choice', options: [{ value: 'HEALTH', label: 'Illness or hospital' }, { value: 'MOTOR', label: 'Vehicle accident, theft or damage' }] },
    { key: 'what', about: 'What happened or the illness', type: 'text' }, { key: 'lossDate', about: 'Date of admission or accident', type: 'date' },
    { key: 'hospital', about: 'Name of the hospital', type: 'text' }, { key: 'amount', about: 'Total of the hospital bill', type: 'money' },
  ],
};
