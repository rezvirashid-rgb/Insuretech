'use client';
import { useCallback, useEffect, useState } from 'react';
import { Bubbles, type Conversation } from '@/components/Talk';
import { day, useDesk } from '@/lib/desk';

interface Admission { id: string; externalRef: string; memberName: string; reason: string; admittedAt: string; hospital: string | null; why: string; claimId: string | null }
const NAME: Record<string, string> = { adviser: 'Sales', claim_concierge: 'Claims', partner_desk: 'Hospitals and garages' };
const STATE: Record<string, string> = { WAITING_PERSON: 'Waiting for us', OPEN: 'With the AI helper', ANSWERED: 'Answered by us' };

/** Where a person takes over from the AI: conversations that need someone, and hospital admissions without a claim. */
const TONE: Record<string, string> = { OPEN: 'info', WAITING_PERSON: 'warn', ANSWERED: 'ok' };

export default function Inbox() {
  const { session, get, post, run, can, bn, err, msg, busy } = useDesk(); const [rows, setRows] = useState<Conversation[]>([]); const [adms, setAdms] = useState<Admission[]>([]); const [id, setId] = useState(''); const [text, setText] = useState(''); const [why, setWhy] = useState('');
  const claims = can('CLAIMS_OFFICER', 'CLAIMS_MANAGER');
  const load = useCallback(async () => { setRows(await get<Conversation[]>('/v1/tenant/inbox')); if (claims) setAdms(await get<Admission[]>('/v1/tenant/admissions')); }, [get, claims]);
  useEffect(() => { if (session) void run(load); }, [session, load, run]);
  if (!session) return null;
  const c = rows.find((x) => x.id === id), act = (f: () => Promise<unknown>, done: string) => run(async () => { await f(); await load(); }, done);
  return (
    <>
      <section className="card"><h1>Staff inbox</h1>{err && <p className="err" role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}
        <div className="scroll"><table><thead><tr><th>Person</th><th>About</th><th>Last message</th><th>State</th><th /></tr></thead><tbody>{rows.map((r) => <tr key={r.id} data-testid="inbox-row"><td>{r.person ?? '—'}</td><td>{NAME[r.agent] ?? r.agent}</td><td>{r.messages[r.messages.length - 1]?.text.slice(0, 80)}</td><td><span className={`chip ${TONE[r.status]}`}>{STATE[r.status]}</span></td><td><button data-testid="open-conversation" onClick={() => setId(r.id)}>Open</button></td></tr>)}</tbody></table></div>{rows.length === 0 && <p className="muted">No conversations.</p>}</section>
      {c && <section className="card" data-testid="conversation"><h2>{c.person} <span className={`chip ${TONE[c.status]}`} data-testid="conversation-state">{STATE[c.status]}</span></h2><Bubbles c={c} bn={bn} me="STAFF" />
        <form className="row" onSubmit={(e) => { e.preventDefault(); void act(async () => { await post(`/v1/tenant/inbox/${c.id}/reply`, { text }); setText(''); }, 'Reply sent. The AI stays silent until you give the conversation back.'); }}><input aria-label="Your reply" style={{ flex: 1 }} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /><button className="primary" data-testid="staff-reply" disabled={busy || !text.trim()}>Reply</button>
          {c.status !== 'OPEN' && <button type="button" data-testid="give-back" disabled={busy} onClick={() => void act(() => post(`/v1/tenant/inbox/${c.id}/give-back`), 'The AI helper has this conversation again.')}>Give back to the AI</button>}</form></section>}
      {claims && <section className="card" data-testid="admissions"><h2>Hospital admissions waiting for a person</h2>{adms.length === 0 && <p className="muted">None waiting.</p>}
        {adms.map((a) => <div key={a.id} className="row" data-testid="admission-row"><span style={{ flex: 1 }}><strong>{a.memberName}</strong> · {a.hospital} · {a.reason} · {day(a.admittedAt)} · {a.why}</span>{!a.claimId && <button className="primary" disabled={busy} data-testid="admission-open" onClick={() => void act(() => post(`/v1/tenant/admissions/${a.id}/open`), 'Claim opened. The customer has been told.')}>Open the claim</button>}<button disabled={busy || why.length < 3} data-testid="admission-close" onClick={() => void act(() => post(`/v1/tenant/admissions/${a.id}/close`, { reason: why }), 'Admission closed.')}>Close</button></div>)}
        {adms.length > 0 && <><label htmlFor="why">Reason for closing</label><input id="why" value={why} onChange={(e) => setWhy(e.target.value)} /></>}</section>}
    </>
  );
}
