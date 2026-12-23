import { assessClaim, type LineIn } from './claims';
import { quote, type QuoteResult } from './engine';
import type { ProductDefinition } from './schema';

/** Replay before launch (idea 2, ADR-021): what would these rules have done to our real customers? Pure, nothing is saved. */
export interface PastClaim { ref: string; member: string | null; lossDate: Date; startsAt: Date; endsAt: Date; input: Record<string, unknown>; lines: LineIn[]; assessedPaisa: number }
export interface PastPolicy { ref: string; input: Record<string, unknown>; claims: PastClaim[] }
export interface History { quotes: Record<string, unknown>[]; policies: PastPolicy[] }
export type Outcome = 'ACCEPT' | 'REFER' | 'DECLINE' | 'CANNOT_PRICE';
export interface Shift { from: Outcome; to: Outcome; count: number; reasons: { text: string; count: number }[] }
export interface GroupRow { group: string; count: number; beforePaisa: number; afterPaisa: number; changeBps: number | null; largestRiseBps: number }
export interface ReplayReport {
  empty: boolean; quotes: number; policies: number; claims: number;
  /** Net premium of the customers both versions can price, so the change is a change of price and not of customers. */
  premium: { compared: number; beforePaisa: number; afterPaisa: number; changeBps: number | null; dearer: number; cheaper: number; same: number; largestRiseBps: number };
  claimCost: { beforePaisa: number; afterPaisa: number; changeBps: number | null; paidLess: number; paidMore: number; nowNothing: number };
  /** Claims over net premium of the compared customers. */
  lossRatioBps: { before: number | null; after: number | null };
  shifts: { customers: Shift[]; quotes: Shift[] };
  groupBy: string | null; groups: GroupRow[];
  /** How many past claims today's rules give exactly the amount that was really assessed. The rest had a survey or a pre-approval, for example. */
  reproduced: { same: number; of: number };
  examples: { ref: string; beforePaisa: number; afterPaisa: number; changeBps: number }[];
}

const bps = (part: number, whole: number) => (whole ? Math.round((part * 10000) / whole) : null);
export const outcomeOf = (q: QuoteResult): Outcome => (q.status === 'OK' ? q.underwriting?.decision ?? 'ACCEPT' : q.status === 'INELIGIBLE' ? 'DECLINE' : 'CANNOT_PRICE');
const whyOf = (q: QuoteResult) => (q.status === 'OK' ? q.underwriting?.reason?.en : q.status === 'INELIGIBLE' ? q.violations[0]?.message.en : q.status === 'INVALID_INPUT' ? `${q.inputErrors[0]?.key}: ${q.inputErrors[0]?.message}` : q.error) ?? 'No reason given';

function shiftsOf(pairs: [QuoteResult, QuoteResult][]): Shift[] {
  const m = new Map<string, { s: Shift; why: Map<string, number> }>();
  for (const [b, a] of pairs) {
    const from = outcomeOf(b), to = outcomeOf(a); if (from === to) continue;
    const id = `${from}>${to}`, x = m.get(id) ?? { s: { from, to, count: 0, reasons: [] }, why: new Map() }, w = whyOf(to === 'ACCEPT' ? b : a);
    x.s.count++; x.why.set(w, (x.why.get(w) ?? 0) + 1); m.set(id, x);
  }
  return [...m.values()].map(({ s, why }) => ({ ...s, reasons: [...why].map(([text, count]) => ({ text, count })).sort((x, y) => y.count - x.count).slice(0, 5) })).sort((x, y) => y.count - x.count);
}
const AGES: [number, string][] = [[25, 'up to 25'], [35, '26–35'], [45, '36–45'], [55, '46–55'], [65, '56–65'], [Infinity, 'over 65']];
/** Age when the product asks for it, otherwise its first choice question (a plan or a vehicle type). */
function groupKey(d: ProductDefinition): { name: string; of: (i: Record<string, unknown>) => string } | null {
  if (d.inputs.some((i) => i.key === 'age')) return { name: 'age', of: (i) => (typeof i.age === 'number' ? AGES.find(([to]) => (i.age as number) <= to)![1] : 'unknown') };
  const e = d.inputs.find((i) => i.type === 'enum');
  return e ? { name: e.key, of: (i) => String(i[e.key] ?? e.default ?? 'unknown') } : null;
}

/** Runs the claims of one policy in order, each member with their own yearly limit, as live claims do. */
function claimsUnder(d: ProductDefinition, claims: PastClaim[], priced: (i: Record<string, unknown>) => QuoteResult) {
  const used = new Map<string, number>();
  return claims.map((c) => {
    const cover = priced(c.input).coverages, k = c.member ?? '';
    const r = assessClaim({ coverages: cover, policyStatus: 'IN_FORCE', policyStartsAt: c.startsAt, policyEndsAt: c.endsAt, lossDate: c.lossDate, lines: c.lines, utilisedPaisa: used.get(k) ?? 0, possibleDuplicate: false });
    used.set(k, (used.get(k) ?? 0) + r.eligiblePaisa);
    return r.eligiblePaisa;
  });
}

export function replay(before: ProductDefinition, after: ProductDefinition, h: History): ReplayReport {
  const g = groupKey(after) ?? groupKey(before), groups = new Map<string, GroupRow>();
  const premium = { compared: 0, beforePaisa: 0, afterPaisa: 0, changeBps: null as number | null, dearer: 0, cheaper: 0, same: 0, largestRiseBps: 0 };
  const cost = { beforePaisa: 0, afterPaisa: 0, changeBps: null as number | null, paidLess: 0, paidMore: 0, nowNothing: 0 }, reproduced = { same: 0, of: 0 };
  const pairs: [QuoteResult, QuoteResult][] = [], examples: ReplayReport['examples'] = [];
  let comparedBefore = 0, comparedAfter = 0;
  const askB = (i: Record<string, unknown>) => quote(before, i), askA = (i: Record<string, unknown>) => quote(after, i);
  for (const p of h.policies) {
    const b = askB(p.input), a = askA(p.input), cb = claimsUnder(before, p.claims, askB), ca = claimsUnder(after, p.claims, askA);
    pairs.push([b, a]);
    p.claims.forEach((c, i) => { cost.beforePaisa += cb[i]; cost.afterPaisa += ca[i]; if (ca[i] < cb[i]) cost.paidLess++; if (ca[i] > cb[i]) cost.paidMore++; if (cb[i] && !ca[i]) cost.nowNothing++; reproduced.of++; if (cb[i] === c.assessedPaisa) reproduced.same++; });
    if (!b.premium || !a.premium) continue;
    const x = b.premium.parts.net, y = a.premium.parts.net, rise = bps(y - x, x) ?? 0;
    premium.compared++; premium.beforePaisa += x; premium.afterPaisa += y; premium.largestRiseBps = Math.max(premium.largestRiseBps, rise);
    if (y > x) premium.dearer++; else if (y < x) premium.cheaper++; else premium.same++;
    comparedBefore += cb.reduce((s, v) => s + v, 0); comparedAfter += ca.reduce((s, v) => s + v, 0);
    if (y !== x) examples.push({ ref: p.ref, beforePaisa: x, afterPaisa: y, changeBps: rise });
    if (g) { const k = g.of(p.input), r = groups.get(k) ?? { group: k, count: 0, beforePaisa: 0, afterPaisa: 0, changeBps: null, largestRiseBps: 0 }; r.count++; r.beforePaisa += x; r.afterPaisa += y; r.largestRiseBps = Math.max(r.largestRiseBps, rise); groups.set(k, r); }
  }
  const order = (s: string) => { const i = AGES.findIndex(([, l]) => l === s); return i < 0 ? 99 : i; };
  return {
    empty: !h.policies.length && !h.quotes.length, quotes: h.quotes.length, policies: h.policies.length, claims: reproduced.of,
    premium: { ...premium, changeBps: bps(premium.afterPaisa - premium.beforePaisa, premium.beforePaisa) },
    claimCost: { ...cost, changeBps: bps(cost.afterPaisa - cost.beforePaisa, cost.beforePaisa) },
    lossRatioBps: { before: bps(comparedBefore, premium.beforePaisa), after: bps(comparedAfter, premium.afterPaisa) },
    shifts: { customers: shiftsOf(pairs), quotes: shiftsOf(h.quotes.map((i) => [askB(i), askA(i)])) },
    groupBy: g?.name ?? null, groups: [...groups.values()].map((r) => ({ ...r, changeBps: bps(r.afterPaisa - r.beforePaisa, r.beforePaisa) })).sort((x, y) => order(x.group) - order(y.group) || x.group.localeCompare(y.group)),
    reproduced, examples: examples.sort((x, y) => Math.abs(y.changeBps) - Math.abs(x.changeBps)).slice(0, 10),
  };
}
