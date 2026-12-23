'use client';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { day, useDesk } from '@/lib/desk';

interface Proposal { id: string; line: string; premiumPaisa: number; input: Record<string, unknown>; uwReason: string | null; createdAt: string }
interface Change { id: string; number: string; before: Record<string, unknown>; after: Record<string, unknown>; deltaPaisa: number; uwReason: string | null; validUntil: string }
const facts = (o: Record<string, unknown>) => Object.entries(o).map(([k, v]) => `${k}: ${String(v)}`).join(' · ');
const diff = (a: Record<string, unknown>, b: Record<string, unknown>) => Object.keys(b).filter((k) => a[k] !== b[k]).map((k) => `${k}: ${String(a[k] ?? '—')} → ${String(b[k])}`).join(' · ');

/** New applications and changes to running policies that a rule sent to a person. */
export default function Underwriting() {
  const { session, get, post, run, err, msg, busy } = useDesk(); const [news, setNews] = useState<Proposal[]>([]); const [changes, setChanges] = useState<Change[]>([]); const [reason, setReason] = useState('');
  const load = useCallback(async () => { setNews(await get<Proposal[]>('/v1/tenant/underwriting/queue')); setChanges(await get<Change[]>('/v1/tenant/policy-changes')); }, [get]);
  useEffect(() => { if (session) void run(load); }, [session, load, run]);
  if (!session) return null;
  const decide = (path: string, decision: string) => void run(async () => { await post(path, { decision, reason }); setReason(''); await load(); }, decision === 'ACCEPT' ? 'Accepted.' : 'Declined.');
  const buttons = (path: string) => <><button className="primary" data-testid="uw-accept" disabled={busy || reason.length < 3} onClick={() => decide(path, 'ACCEPT')}>Accept</button> <button data-testid="uw-decline" disabled={busy || reason.length < 3} onClick={() => decide(path, 'DECLINE')}>Decline</button></>;
  return (
    <>
      <section className="card"><h1>Underwriting</h1>{err && <p className="err" role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}<label htmlFor="uwr">Reason for your decision (the customer can see it)</label><input id="uwr" value={reason} onChange={(e) => setReason(e.target.value)} /></section>
      <section className="card"><h2>New applications</h2><div className="scroll"><table><tbody>{news.map((p) => <tr key={p.id} data-testid="uw-row"><td>{p.line}</td><td>{facts(p.input)}</td><td>{p.uwReason}</td><td className="num">{formatTaka(p.premiumPaisa)}</td><td>{buttons(`/v1/tenant/underwriting/${p.id}/decide`)}</td></tr>)}</tbody></table></div>{news.length === 0 && <p className="muted">None waiting.</p>}</section>
      <section className="card"><h2>Changes to running policies</h2><div className="scroll"><table><tbody>{changes.map((c) => <tr key={c.id} data-testid="change-row"><td>{c.number}</td><td>{diff(c.before, c.after)}</td><td>{c.uwReason}</td><td className="num">{formatTaka(c.deltaPaisa)}</td><td>until {day(c.validUntil)}</td><td>{buttons(`/v1/tenant/policy-changes/${c.id}/decide`)}</td></tr>)}</tbody></table></div>{changes.length === 0 && <p className="muted">None waiting.</p>}</section>
    </>
  );
}
