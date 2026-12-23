import { describe, expect, it } from 'vitest';
import { forbiddenTopic, healthFamilyShield, mergeDefinition, quote, replay, validateDefinition, type History, type ProductDefinition } from './index';

const valid = (d: unknown): ProductDefinition => { const r = validateDefinition(d); if (!r.ok) throw new Error(JSON.stringify(r.issues)); return r.definition; };
const live = valid(healthFamilyShield()), D = (s: string) => new Date(`${s}T00:00:00Z`);
const claim = (input: Record<string, unknown>, paisa: number, on = '2026-06-01', assessedPaisa = paisa) => ({ ref: 'c', member: null, lossDate: D(on), startsAt: D('2026-01-01'), endsAt: D('2027-01-01'), input, lines: [{ benefit: 'HOSPITALISATION', description: 'Stay', amountPaisa: paisa }], assessedPaisa });
const history: History = {
  quotes: [{ age: 30, plan: 'SILVER' }, { age: 64, plan: 'GOLD' }],
  policies: [24, 35, 48, 60].map((age) => { const input = { age, plan: 'SILVER' }; return { ref: `P${age}`, input, claims: age === 48 ? [claim(input, 40_000_000), claim(input, 30_000_000, '2026-08-01', 10_000_000)] : [] }; }),
};

describe('replay', () => {
  it('an unchanged product changes nothing at all', () => {
    const r = replay(live, live, history);
    expect(r.premium).toMatchObject({ compared: 4, same: 4, dearer: 0, cheaper: 0, changeBps: 0 }); expect(r.shifts).toEqual({ customers: [], quotes: [] });
    expect(r.claimCost).toMatchObject({ beforePaisa: 50_000_000, afterPaisa: 50_000_000, paidLess: 0 }); expect(r.reproduced).toEqual({ same: 2, of: 2 }); expect(r.examples).toEqual([]);
  });
  it('a smaller limit costs less and says who gets nothing', () => {
    const cov = live.coverages.map((c) => (c.code === 'HOSPITALISATION' ? { ...c, limitBy: undefined, limit: 30_000_000 } : c));
    const r = replay(live, valid({ ...live, coverages: cov }), history);
    expect(r.claimCost).toMatchObject({ beforePaisa: 50_000_000, afterPaisa: 30_000_000, paidLess: 2, nowNothing: 1, changeBps: -4000 });
    expect(r.lossRatioBps.after!).toBeLessThan(r.lossRatioBps.before!);
  });
  it('a new refusal rule names the people and the reason', () => {
    const r = replay(live, valid({ ...live, eligibility: [...live.eligibility, { id: 'youngOnly', when: { '>': [{ var: 'input.age' }, 45] }, message: { en: 'Only up to 45' } }] }), history);
    const s = r.shifts.customers.filter((x) => x.to === 'DECLINE'); expect(s.reduce((n, x) => n + x.count, 0)).toBe(2); expect(s[0].reasons[0].text).toBe('Only up to 45');
    expect(r.premium.compared).toBe(2); // the refused two are not mixed into the price change
  });
  it('a price rise adds up over the age groups', () => {
    const dearer = JSON.parse(JSON.stringify(live)) as ProductDefinition; for (const t of dearer.tables) for (const x of t.rows) x.value *= 2;
    const r = replay(live, valid(dearer), history); expect(r.premium.dearer).toBe(4); expect(r.groupBy).toBe('age'); expect(r.groups.map((x) => x.group)).toEqual(['up to 25', '26–35', '46–55', '56–65']);
    expect(r.groups.reduce((s, x) => s + x.afterPaisa, 0)).toBe(r.premium.afterPaisa); expect(r.premium.beforePaisa).toBe(history.policies.reduce((s, p) => s + quote(live, p.input).premium!.parts.net, 0));
  });
  it('a question we never asked before is shown as "cannot price", never guessed', () => {
    const r = replay(live, valid({ ...live, inputs: [...live.inputs, { key: 'bloodPressure', label: { en: 'Blood pressure' }, type: 'integer', required: true }] }), history);
    expect(r.shifts.customers.every((s) => s.to === 'CANNOT_PRICE')).toBe(true); expect(r.premium.compared).toBe(0); expect(r.premium.changeBps).toBeNull();
  });
  it('no history is said plainly', () => { expect(replay(live, live, { quotes: [], policies: [] })).toMatchObject({ empty: true, policies: 0 }); });
});

describe('red lines', () => {
  it.each([['religion', 'Your religion'], ['family_faith', 'x'], ['q1', 'আপনার ধর্ম'], ['dnaTest', 'x'], ['q2', 'Inherited illness'], ['whatsappUse', 'x'], ['callHistory', 'x']])('refuses the question %s / %s', (key, en) => {
    const r = validateDefinition({ ...live, inputs: [...live.inputs, { key, label: { en }, type: 'boolean', required: false, default: false }] });
    expect(r.ok).toBe(false); expect(!r.ok && r.issues[0].message).toMatch(/never price or select/);
  });
  it('refuses it as an answer too, also through an inherited product', () => {
    const r = validateDefinition(mergeDefinition(live, { inputs: [...live.inputs, { key: 'group', label: { en: 'Group' }, type: 'enum', required: false, default: 'A', options: [{ value: 'A', label: { en: 'Muslim' } }] }] })); expect(r.ok).toBe(false);
  });
  it('leaves honest questions alone', () => { for (const t of ['Chattogram', 'Broadcaster', 'Generator on site', 'Message to the surveyor', 'General health', 'Smoker']) expect([t, forbiddenTopic([t])]).toEqual([t, null]); });
});
