'use client';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { day, useDesk } from '@/lib/desk';
import { Stat } from '@/components/ui';

interface Overview { receivablePaisa: number; overduePaisa: number; lapsedPolicies: number; overdue: { policyId: string; number: string; seq: number; dueAt: string; amountPaisa: number; graceEndsAt: string }[] }
interface Refund { id: string; number: string; amountPaisa: number; status: string; makerUserId: string | null; createdAt: string }
interface Ran { checked: number; reminded: number; overdue: number; lapsed: number; offersExpired: number }

/** Money customers still owe us, and money we owe them. A refund needs two people. */
export default function BillingPage() {
  const { session, get, post, run, can, err, msg, busy } = useDesk(); const [o, setO] = useState<Overview | null>(null); const [refunds, setRefunds] = useState<Refund[]>([]); const [ran, setRan] = useState<Ran | null>(null);
  const seesRefunds = can('FINANCE_MAKER', 'FINANCE_CHECKER', 'COMPLIANCE', 'EXECUTIVE');
  const load = useCallback(async () => { setO(await get<Overview>('/v1/tenant/billing')); if (seesRefunds) setRefunds(await get<Refund[]>('/v1/tenant/refunds')); }, [get, seesRefunds]);
  useEffect(() => { if (session) void run(load); }, [session, load, run]);
  if (!session) return null;
  const act = (f: () => Promise<unknown>, done: string) => run(async () => { await f(); await load(); }, done);
  return (
    <>
      <section className="card"><h1>Billing and refunds</h1>{err && <p className="err" role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}
        {o && <div className="stats" data-testid="billing-metrics"><Stat label="Still to receive" value={formatTaka(o.receivablePaisa)} /><Stat label="Overdue" value={formatTaka(o.overduePaisa)} tone={o.overduePaisa ? 'warn' : ''} /><Stat label="Lapsed policies" value={o.lapsedPolicies} /></div>}
        {can('FINANCE_MAKER', 'INSURER_ADMIN') && <p><button disabled={busy} data-testid="run-billing" onClick={() => void act(async () => setRan(await post<Ran>('/v1/tenant/billing/run')), 'The daily billing job has run.')}>Run the daily billing job</button> <span className="muted">Sends reminders, then ends cover that is unpaid after the grace days.</span></p>}
        {ran && <p role="status" data-testid="billing-ran">{ran.checked} checked · {ran.reminded} reminded · {ran.overdue} overdue · {ran.lapsed} lapsed · {ran.offersExpired} change offers expired</p>}</section>
      <section className="card"><h2>Overdue instalments</h2><div className="scroll"><table><thead><tr><th>Policy</th><th>Instalment</th><th>Was due</th><th>Amount</th><th>Cover ends if unpaid</th></tr></thead><tbody>{o?.overdue.map((x) => <tr key={x.policyId + x.seq} data-testid="overdue-row"><td>{x.number}</td><td>{x.seq}</td><td>{day(x.dueAt)}</td><td className="num">{formatTaka(x.amountPaisa)}</td><td>{day(x.graceEndsAt)}</td></tr>)}</tbody></table></div>{o?.overdue.length === 0 && <p className="muted">Nothing is overdue.</p>}</section>
      {seesRefunds && <section className="card"><h2>Refunds</h2><div className="scroll"><table><thead><tr><th>Policy</th><th>Since</th><th>Amount</th><th>State</th><th /></tr></thead><tbody>{refunds.map((r) => <tr key={r.id} data-testid="refund-row"><td>{r.number}</td><td>{day(r.createdAt)}</td><td className="num">{formatTaka(r.amountPaisa)}</td><td>{r.status === 'DUE' ? 'To be prepared' : r.status === 'PENDING_RELEASE' ? 'Waits for the second person' : r.status === 'PAID' ? 'Paid' : r.status === 'SENDING' ? 'On its way' : r.status}</td><td>
        {r.status === 'DUE' && can('FINANCE_MAKER') && <button data-testid="refund-instruct" disabled={busy} onClick={() => void act(() => post(`/v1/tenant/refunds/${r.id}/instruct`), 'Refund prepared. A second person must release it.')}>Prepare</button>}
        {r.status === 'PENDING_RELEASE' && can('FINANCE_CHECKER') && <button className="primary" data-testid="refund-release" disabled={busy} onClick={() => void act(() => post(`/v1/tenant/refunds/${r.id}/release`), 'Refund released. It shows Paid when the money has arrived.')}>Release</button>}</td></tr>)}</tbody></table></div>{refunds.length === 0 && <p className="muted">No refunds.</p>}</section>}
    </>
  );
}
