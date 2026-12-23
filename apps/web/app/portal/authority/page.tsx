'use client';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { day, useDesk } from '@/lib/desk';

type Scope = 'CLAIM' | 'PREAUTH';
interface Band { uptoPaisa: number | null; roles: string[] }
interface Matrix { id: string; scope: Scope; versionNo: number; bands: Band[]; status: string; reason: string; proposedBy: string | null; decidedBy: string | null; proposedByUserId: string; createdAt: string }
const ROLE: Record<string, string> = { CLAIMS_OFFICER: 'Claims officer', CLAIMS_MANAGER: 'Claims manager', EXECUTIVE: 'Executive' };
const WHO: string[][] = [['CLAIMS_OFFICER'], ['CLAIMS_MANAGER'], ['CLAIMS_MANAGER', 'EXECUTIVE']];
const who = (r: string[]) => r.map((x) => ROLE[x] ?? x).join(' + '), TITLE = { CLAIM: 'Paying a claim', PREAUTH: 'Approving a hospital stay in advance' };
const Bands = ({ bands }: { bands: Band[] }) => <table><tbody>{bands.map((b, i) => <tr key={i} data-testid="band"><td>{b.uptoPaisa === null ? 'Above that' : `Up to ${formatTaka(b.uptoPaisa)}`}</td><td>{who(b.roles)}</td></tr>)}</tbody></table>;

/** Who may approve how much. One person proposes, an executive decides, and nobody decides their own proposal. */
export default function AuthorityPage() {
  const { session, get, post, run, can, err, msg, busy } = useDesk(); const [rows, setRows] = useState<Matrix[]>([]); const [edit, setEdit] = useState<{ scope: Scope; bands: { taka: string; roles: string[] }[] } | null>(null); const [reason, setReason] = useState(''); const [note, setNote] = useState('');
  const load = useCallback(async () => setRows(await get<Matrix[]>('/v1/tenant/authority')), [get]);
  useEffect(() => { if (session) void run(load); }, [session, load, run]);
  if (!session) return null;
  const act = (f: () => Promise<unknown>, done: string) => run(async () => { await f(); await load(); }, done);
  const set = (i: number, o: Partial<{ taka: string; roles: string[] }>) => edit && setEdit({ ...edit, bands: edit.bands.map((b, j) => (i === j ? { ...b, ...o } : b)) });
  return (
    <>
      <section className="card"><h1>Approval limits</h1><p className="muted">A new limit counts for claims filed after it is approved. A death claim always needs a claims manager and an executive.</p>{err && <p className="err" role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}</section>
      {(['CLAIM', 'PREAUTH'] as const).map((s) => { const mine = rows.filter((r) => r.scope === s), now = mine.find((r) => r.status === 'ACTIVE'), next = mine.find((r) => r.status === 'PROPOSED'), old = mine.filter((r) => !['ACTIVE', 'PROPOSED'].includes(r.status)); return (
        <section className="card" key={s} data-testid={`scope-${s}`}><h2>{TITLE[s]}</h2>
          {now ? <><p>In force: version {now.versionNo}{now.decidedBy && `, approved by ${now.decidedBy}`}</p><Bands bands={now.bands} /></> : <p className="muted">The built-in limits apply.</p>}
          {next && <div data-testid="proposal"><h3>Proposed by {next.proposedBy}: {next.reason}</h3><Bands bands={next.bands} />
            {can('EXECUTIVE') && next.proposedByUserId !== session.user.id ? <div className="row"><input aria-label="Note" placeholder="Note" value={note} onChange={(e) => setNote(e.target.value)} /><button className="primary" data-testid="authority-approve" disabled={busy || note.length < 3} onClick={() => void act(() => post(`/v1/tenant/authority/${next.id}/decide`, { decision: 'APPROVE', note }), 'The new limits are in force.')}>Approve</button><button disabled={busy || note.length < 3} data-testid="authority-refuse" onClick={() => void act(() => post(`/v1/tenant/authority/${next.id}/decide`, { decision: 'REFUSE', note }), 'The proposal is refused.')}>Refuse</button></div> : <p className="muted">Waits for an executive.</p>}</div>}
          {!next && now && can('CLAIMS_MANAGER', 'INSURER_ADMIN') && edit?.scope !== s && <button data-testid={`propose-${s}`} onClick={() => { setReason(''); setEdit({ scope: s, bands: now.bands.map((b) => ({ taka: b.uptoPaisa === null ? '' : String(b.uptoPaisa / 100), roles: b.roles })) }); }}>Propose a change</button>}
          {edit?.scope === s && <div data-testid="authority-form">{edit.bands.map((b, i) => <div className="row" key={i}>{b.taka === '' && i === edit.bands.length - 1 ? <span style={{ width: '12rem' }}>Above that</span> : <input aria-label={`Limit ${i + 1} in Taka`} type="number" min={1} style={{ width: '12rem' }} value={b.taka} onChange={(e) => set(i, { taka: e.target.value })} />}<select aria-label={`Who, level ${i + 1}`} value={b.roles.join('+')} onChange={(e) => set(i, { roles: e.target.value.split('+') })}>{[...WHO, ...(WHO.some((w) => w.join('+') === b.roles.join('+')) ? [] : [b.roles])].map((w) => <option key={w.join('+')} value={w.join('+')}>{who(w)}</option>)}</select></div>)}
            <label htmlFor="reason">Why</label><input id="reason" value={reason} onChange={(e) => setReason(e.target.value)} />
            <div className="row" style={{ marginTop: '.5rem' }}><button className="primary" data-testid="authority-send" disabled={busy || reason.length < 5} onClick={() => void act(async () => { await post('/v1/tenant/authority', { scope: s, reason, bands: edit.bands.map((b, i) => ({ uptoPaisa: i === edit.bands.length - 1 ? null : Math.round(Number(b.taka) * 100), roles: b.roles })) }); setEdit(null); }, 'Sent to an executive for approval.')}>Send for approval</button><button onClick={() => setEdit(null)}>Cancel</button></div></div>}
          {old.length > 0 && <details><summary>History</summary><ul>{old.map((r) => <li key={r.id}>Version {r.versionNo}, {r.status.toLowerCase()}: {r.reason} ({r.proposedBy}, {day(r.createdAt)})</li>)}</ul></details>}</section>); })}
    </>
  );
}
