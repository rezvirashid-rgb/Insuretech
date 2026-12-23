'use client';
import { formatTaka } from '@rokkhok/shared';
import { change, pct } from '@/lib/finance';
import { ChangeBars } from './chart';
import { Stat, words } from './ui';

interface Shift { from: string; to: string; count: number; reasons: { text: string; count: number }[] }
export interface Replay { id: string; createdAt: string; comparedWith: number | null; current?: boolean; report: {
  empty: boolean; quotes: number; policies: number; claims: number; premium: { compared: number; beforePaisa: number; afterPaisa: number; changeBps: number | null; dearer: number; cheaper: number; same: number; largestRiseBps: number };
  claimCost: { beforePaisa: number; afterPaisa: number; changeBps: number | null; paidLess: number; paidMore: number; nowNothing: number }; lossRatioBps: { before: number | null; after: number | null };
  shifts: { customers: Shift[]; quotes: Shift[] }; groupBy: string | null; groups: { group: string; count: number; beforePaisa: number; afterPaisa: number; changeBps: number | null; largestRiseBps: number }[];
  reproduced: { same: number; of: number }; examples: { ref: string; beforePaisa: number; afterPaisa: number; changeBps: number }[] } }

const some = (n: number, one: string, more: string) => `${n} ${n === 1 ? one : more}`;
const Shifts = ({ title, rows }: { title: string; rows: Shift[] }) => rows.length === 0 ? null : <><h4>{title}</h4><ul>{rows.map((s) => <li key={s.from + s.to} data-testid="shift">{s.count} × {words(s.from).toLowerCase()} → <strong>{words(s.to).toLowerCase()}</strong>: {s.reasons.map((x) => `${x.text} (${x.count})`).join('; ')}</li>)}</ul></>;

/** What a draft would have done to our real customers. Only facts about our own past, never a forecast. */
export function ReplayReport({ r }: { r: Replay }) {
  const x = r.report;
  if (x.empty) return <p role="note" data-testid="replay-empty">Nobody has bought this product yet, so there is no past to compare with. This proves nothing about the price.</p>;
  return (
    <div data-testid="replay-report"><p>Tried on {some(x.policies, 'past policy', 'past policies')}, {some(x.claims, 'claim', 'claims')} and {some(x.quotes, 'different price request', 'different price requests')}.</p>
      <div className="stats"><Stat label="Premium" value={change(x.premium.changeBps)} /><Stat label="Claims we would have paid" value={change(x.claimCost.changeBps)} /><Stat label="Claims per Taka, before" value={pct(x.lossRatioBps.before)} /><Stat label="Claims per Taka, after" value={pct(x.lossRatioBps.after)} /></div>
      <table><thead><tr><th /><th className="num">Before</th><th className="num">After</th></tr></thead><tbody><tr><td>Premium of the same {some(x.premium.compared, 'customer', 'customers')}</td><td className="num">{formatTaka(x.premium.beforePaisa)}</td><td className="num" data-testid="replay-premium">{formatTaka(x.premium.afterPaisa)}</td></tr><tr><td>Their claims</td><td className="num">{formatTaka(x.claimCost.beforePaisa)}</td><td className="num">{formatTaka(x.claimCost.afterPaisa)}</td></tr></tbody></table>
      <p>{x.premium.dearer} would pay more{x.premium.largestRiseBps > 0 && ` (the largest rise is ${change(x.premium.largestRiseBps)})`}, {x.premium.cheaper} less, {x.premium.same} the same. {some(x.claimCost.paidLess, 'claim', 'claims')} would have paid less{x.claimCost.nowNothing > 0 && `, ${x.claimCost.nowNothing} of them nothing at all`}, {x.claimCost.paidMore} more.</p>
      <Shifts title="Customers we would treat differently" rows={x.shifts.customers} /><Shifts title="Price requests we would answer differently" rows={x.shifts.quotes} />
      {x.groups.length > 0 && <><h4>Who is hit hardest, by {x.groupBy === 'age' ? 'age' : (x.groupBy ?? 'group').replace(/([A-Z])/g, ' $1').toLowerCase()}</h4><ChangeBars testid="replay-groups" rows={x.groups.map((g) => ({ label: `${g.group} (${g.count})`, bps: g.changeBps, title: `${formatTaka(g.beforePaisa)} before, ${formatTaka(g.afterPaisa)} after` }))} /></>}
      {x.examples.length > 0 && <details><summary>The largest changes, one by one</summary><table><tbody>{x.examples.map((e) => <tr key={e.ref}><td>{e.ref}</td><td className="num">{formatTaka(e.beforePaisa)}</td><td className="num">{formatTaka(e.afterPaisa)}</td><td className="num">{change(e.changeBps)}</td></tr>)}</tbody></table></details>}
      <p className="muted">The rules give the exact amount that was really assessed for {x.reproduced.same} of {some(x.reproduced.of, 'claim', 'claims')}.{x.reproduced.same < x.reproduced.of && ' The others had a survey or an earlier approval, for example.'} Customers who would have left are not guessed.</p></div>
  );
}
