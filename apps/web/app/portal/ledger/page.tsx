'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError } from '@/lib/api';
import { day } from '@/lib/desk';
import { useApp } from '@/lib/session';
import { Status } from '@/components/ui';

interface Row { code: string; name: string; type: string; debitPaisa: number; creditPaisa: number; balancePaisa: number }
interface TB { rows: Row[]; debitPaisa: number; creditPaisa: number; differencePaisa: number; balanced: boolean; funds: string[]; checks: { name: string; booksPaisa: number; operationsPaisa: number; ok: boolean }[] }
interface Entry { id: string; seq: number; entryDate: string; kind: string; description: string; policyId: string | null; claimId: string | null; decisionId: string | null; lines: { lineNo: number; account: string; debitPaisa: number; creditPaisa: number; fund: string }[] }
interface Seals { ok: boolean; code: string; brokenSeal: number | null; waitingToBeSealed: number; seals: { sealNo: number; entryCount: number; sealedAt: string; hash: string }[] }
interface Rec { decisions: { id: string; kind: string; outcome: string; actorType: string; authority: string | null; amountPaisa: number | null; reason: string | null; evidenceIds: string[] }[]; evidence: { id: string; kind: string; source: string }[] }

export default function Ledger() {
  const { session, ready } = useApp(); const router = useRouter(); const t = session?.accessToken ?? null;
  const [tb, setTb] = useState<TB | null>(null); const [seals, setSeals] = useState<Seals | null>(null); const [entries, setEntries] = useState<Entry[]>([]); const [acc, setAcc] = useState<string | null>(null); const [rec, setRec] = useState<{ id: string; r: Rec } | null>(null); const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  const fail = (e: unknown) => setErr(e instanceof ApiError ? e.message : 'Network error');
  const load = useCallback(async () => { if (!t) return; try { setTb(await api<TB>('/v1/tenant/ledger/trial-balance', { token: t })); setSeals(await api<Seals>('/v1/tenant/ledger/seals', { token: t })); } catch (e) { fail(e); } }, [t]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (t) void api<Entry[]>(`/v1/tenant/ledger/entries?limit=30${acc ? `&account=${acc}` : ''}`, { token: t }).then(setEntries).catch(fail); }, [t, acc]);
  if (!session) return null;
  const why = async (id: string) => { try { setRec({ id, r: await api<Rec>(`/v1/tenant/records/${id}`, { token: t }) }); } catch (e) { fail(e); } };
  const seal = async () => { setErr(''); try { const r = await api<{ sealed: boolean; sealNo?: number }>('/v1/tenant/ledger/seals', { method: 'POST', body: {}, token: t }); await load(); setMsg(r.sealed ? `Seal ${r.sealNo} made` : 'Nothing new to seal'); } catch (e) { fail(e); } };
  return (
    <>
      <h1>Ledger</h1>{err && <p className="err" role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}
      {tb && <section className="card"><h2>Trial balance <Status v={tb.balanced ? 'BALANCED' : 'NOT BALANCED'} data-testid="balanced" /></h2>
        <table><thead><tr><th>Account</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Balance</th></tr></thead>
          <tbody>{tb.rows.map((r) => <tr key={r.code} data-testid={`acc-${r.code}`}><td><button className="link" onClick={() => setAcc(acc === r.code ? null : r.code)} aria-pressed={acc === r.code}>{r.code} {r.name}</button></td><td className="num">{formatTaka(r.debitPaisa)}</td><td className="num">{formatTaka(r.creditPaisa)}</td><td className="num">{formatTaka(Math.abs(r.balancePaisa))} {r.balancePaisa === 0 ? '' : r.balancePaisa > 0 ? 'Dr' : 'Cr'}</td></tr>)}</tbody>
          <tfoot><tr><th>Total</th><th className="num">{formatTaka(tb.debitPaisa)}</th><th className="num">{formatTaka(tb.creditPaisa)}</th><th className="num" data-testid="difference">{formatTaka(tb.differencePaisa)}</th></tr></tfoot></table>
        <h3>Do the books match daily operations?</h3>
        {tb.checks.map((c) => <p key={c.name} data-testid="control" className={c.ok ? '' : 'err'}><Status v={c.ok ? 'MATCH' : 'MISMATCH'} />{c.name}: {formatTaka(c.booksPaisa)}{!c.ok && ` in the books, ${formatTaka(c.operationsPaisa)} in operations`}</p>)}</section>}
      <section className="card"><h2>Entries{acc ? ` on account ${acc}` : ''}</h2>
        {entries.length === 0 && <p className="muted">No entries yet.</p>}
        {entries.map((e) => <details key={e.id} data-testid="entry"><summary>{e.seq}. {e.description} <span className="muted">{day(e.entryDate)}</span></summary>
          <table><thead><tr><th>Account</th><th>Fund</th><th>Debit</th><th>Credit</th></tr></thead><tbody>{e.lines.map((l) => <tr key={l.lineNo}><td>{l.account}</td><td>{l.fund}</td><td>{l.debitPaisa ? formatTaka(l.debitPaisa) : ''}</td><td>{l.creditPaisa ? formatTaka(l.creditPaisa) : ''}</td></tr>)}</tbody></table>
          {e.claimId && <button onClick={() => void why(e.claimId!)}>Why was this paid?</button>}
          {rec && rec.id === e.claimId && <div data-testid="why">{rec.r.decisions.map((d) => <p key={d.id}><Status v={d.actorType} />{d.kind}: {d.outcome}{d.authority && ` by ${d.authority}`}{d.amountPaisa !== null && `, ${formatTaka(d.amountPaisa)}`} <span className="muted">{d.reason} · {d.evidenceIds.length} evidence item(s)</span></p>)}<p className="muted">Evidence: {rec.r.evidence.map((x) => `${x.kind} (${x.source})`).join(', ') || 'none'}</p></div>}</details>)}
      </section>
      {seals && <section className="card"><h2>Glass insurer: seals <Status v={seals.ok ? 'INTACT' : `BROKEN AT SEAL ${seals.brokenSeal}`} tone={seals.ok ? 'ok' : 'bad'} data-testid="seal-state" /></h2>
        <p className="muted">Each seal locks every entry so far. Changing an old entry breaks it, and the public can see that. {seals.waitingToBeSealed} entries are waiting for the next seal.</p>
        <div className="row"><button className="primary" onClick={() => void seal()} data-testid="seal">Seal now</button><a href={`/books/${seals.code}`}>Open the public check</a></div>
        {seals.seals.slice(-5).reverse().map((s) => <p key={s.sealNo} className="muted" style={{ overflowWrap: 'anywhere' }}>Seal {s.sealNo}, {s.sealedAt.slice(0, 10)}, {s.entryCount} entries: <code>{s.hash}</code></p>)}</section>}
    </>
  );
}
