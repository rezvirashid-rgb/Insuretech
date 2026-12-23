'use client';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { Messages, Sign } from '@/components/finance';
import { Rules } from '@/components/rules';
import { Stat, Status } from '@/components/ui';
import { day, useDesk } from '@/lib/desk';

interface Try { no: number; reference: string; provider: string; account: string | null; status: string; reason: string | null; sentAt: string }
interface Payout { id: string; title: string; payeeName: string; amountPaisa: number; rail: string; status: string; hold: string | null; reason: string | null; createdAt: string; paidAt: string | null; tries: Try[] }
interface List { open: Payout[]; paid: Payout[]; totals: { status: string; count: number; amountPaisa: number }[] }
const WHY: Record<string, string> = {
  WALLET_CHANGED: 'The customer chose this wallet less than three days ago. Call them on their old number before you allow it.', NAME_DIFFERS: 'The wallet carries another name than the policy.',
  NO_WALLET: 'This number has no wallet. The customer has been asked for another one.', WALLET_BLOCKED: 'The wallet company refused: the wallet is blocked. The customer has been asked for another one.',
  NO_ANSWER: 'The wallet company did not answer. We do not know yet whether the money arrived, so it cannot be sent again. We keep asking.', NOT_FOUND: 'The wallet company never received the order. It is safe to try again.',
  DAY_LIMIT: 'Today’s limit for all wallets is used up. It goes out tomorrow by itself.', WALLET_DAY_LIMIT: 'This wallet has reached its limit for today. It goes out tomorrow by itself.', LOW_BALANCE: 'Our own account with the wallet company is too low. It goes out once you fill it up.', NO_LIMITS: 'No limits for wallet payments are set.',
};
const COMPANY: Record<string, string> = { BKASH: 'bKash', NAGAD: 'Nagad', ROCKET: 'Rocket', BANK: 'Bank transfer' };
const where = (p: Payout) => { const t = p.tries.at(-1); return t ? `${COMPANY[t.provider] ?? t.provider}${t.account ? ` ${t.account}` : ''}` : p.rail === 'BANK' ? 'Bank transfer' : 'Not sent yet'; };

/** Money that two people released, on its way to the customer. Only what is stuck needs anyone. */
export default function PayoutsPage() {
  const d = useDesk(), { session, get, post, run, can, busy } = d; const [l, setL] = useState<List | null>(null); const sees = can('FINANCE_MAKER', 'FINANCE_CHECKER', 'COMPLIANCE', 'EXECUTIVE'), works = can('FINANCE_MAKER', 'FINANCE_CHECKER');
  const load = useCallback(async () => { if (sees) setL(await get<List>('/v1/tenant/payouts')); }, [get, sees]);
  useEffect(() => { if (session) void run(load); }, [session, load, run]);
  if (!session) return null;
  if (!sees) return <section className="card"><h1>Payouts</h1><p className="muted">Finance, compliance and the management see this page.</p></section>;
  const act = (id: string, what: string, body: object = {}) => run(async () => { const r = await post<{ status?: string }>(`/v1/tenant/payouts/${id}/${what}`, body); await load(); return r; }, what === 'ask-customer' ? 'The customer got a message.' : 'Done. See the new state below.');
  const sum = (s: string) => l?.totals.find((t) => t.status === s), stuck = l?.open.filter((p) => p.hold || p.status === 'FAILED' || p.status === 'UNCLEAR') ?? [], moving = (l?.open.length ?? 0) - stuck.length;
  return (
    <>
      <section className="card"><h1>Payouts</h1><p className="muted">A payment leaves our books only when the wallet company confirms it. An unclear answer is never answered by sending again.</p><Messages d={d} />
        {l && <div className="stats" data-testid="payout-metrics"><Stat label="Need a look" value={stuck.length} tone={stuck.length ? 'warn' : ''} /><Stat label="On their way" value={moving} /><Stat label="Paid" value={sum('PAID')?.count ?? 0} /><Stat label="Paid in total" value={formatTaka(sum('PAID')?.amountPaisa ?? 0)} /></div>}</section>
      <section className="card"><h2>Need a look</h2>{l && stuck.length === 0 && <p className="muted">Nothing is stuck.</p>}
        {stuck.map((p) => <article key={p.id} className="said" style={{ whiteSpace: 'normal' }} data-testid="payout-stuck" data-code={p.hold ?? p.reason ?? p.status}>
          <div className="row between"><strong>{p.title} · {formatTaka(p.amountPaisa)}</strong><Status v={p.hold ? 'WAITING_PERSON' : p.status} /></div>
          <p style={{ margin: '.3rem 0' }}>{p.payeeName} · {where(p)} · since {day(p.createdAt)}</p><p style={{ margin: '.3rem 0' }}>{WHY[p.hold ?? p.reason ?? ''] ?? p.hold ?? p.reason}</p>
          {works && <div className="row">
            {p.status === 'UNCLEAR' && <button data-testid="payout-ask" disabled={busy} onClick={() => void act(p.id, 'ask')}>Ask the wallet company now</button>}
            {(p.status === 'FAILED' || p.hold === 'NO_WALLET') && <><button className="primary" data-testid="payout-retry" disabled={busy} onClick={() => void act(p.id, 'retry')}>Try again</button><button disabled={busy} data-testid="payout-ask-customer" onClick={() => void act(p.id, 'ask-customer')}>Ask the customer for another wallet</button></>}</div>}
          {(p.hold === 'WALLET_CHANGED' || p.hold === 'NAME_DIFFERS') && (can('FINANCE_CHECKER') ? <Sign label="Allow this wallet" hint="How did you check it?" busy={busy} testid="payout-allow" onSign={(reason) => act(p.id, 'allow', { reason })} /> : <p className="muted">Waits for the finance checker.</p>)}
          {p.tries.length > 0 && <details><summary>{p.tries.length === 1 ? 'One attempt' : `${p.tries.length} attempts`}</summary><ul>{p.tries.map((t) => <li key={t.no}>{day(t.sentAt)} · {COMPANY[t.provider] ?? t.provider} {t.account} · {t.reference} <Status v={t.status} /></li>)}</ul></details>}</article>)}</section>
      <section className="card"><h2>Paid lately</h2><div className="scroll"><table><thead><tr><th>For</th><th>To</th><th>Where</th><th>Amount</th><th>Paid on</th><th>Reference</th></tr></thead><tbody>{l?.paid.map((p) => <tr key={p.id} data-testid="payout-paid"><td>{p.title}</td><td>{p.payeeName}</td><td>{where(p)}</td><td className="num">{formatTaka(p.amountPaisa)}</td><td>{day(p.paidAt)}</td><td>{p.tries.at(-1)?.reference}</td></tr>)}</tbody></table></div>{l?.paid.length === 0 && <p className="muted">Nothing has been paid yet.</p>}</section>
      <Rules keys={['WALLET_LIMITS']} />
    </>
  );
}
