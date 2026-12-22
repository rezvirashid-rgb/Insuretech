'use client';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api, ApiError } from '@/lib/api';

interface V { insurer: string; code: string; ok: boolean; brokenSeal: number | null; waitingToBeSealed: number; seals: { sealNo: number; fromSeq: number; toSeq: number; entryCount: number; sealedAt: string; hash: string }[] }

/** Public: were an insurer's books changed after they were sealed? Shows no amounts and no names. */
export default function Books() {
  const { code } = useParams<{ code: string }>(); const [v, setV] = useState<V | null>(null); const [err, setErr] = useState(''); const [saved, setSaved] = useState('');
  useEffect(() => { void api<V>(`/v1/public/books/${encodeURIComponent(code)}`).then(setV).catch((e) => setErr(e instanceof ApiError ? e.message : 'Network error')); }, [code]);
  const s = saved.trim().toLowerCase(); const hit = v?.seals.find((x) => x.hash === s);
  return (
    <section className="card">
      <h1>Book check{v && `: ${v.insurer}`}</h1>
      {err && <p className="err" role="alert">{err}</p>}{!v && !err && <p>Checking every sealed entry…</p>}
      {v && <>
        {v.seals.length === 0 ? <p>No seal has been made yet.</p> : v.ok ? <p role="status" data-testid="book-ok">✓ All {v.seals.at(-1)!.toSeq} sealed entries match their seals.</p> : <p className="err" role="alert" data-testid="book-broken">✗ Seal {v.brokenSeal} no longer matches: entries it covers were changed after sealing.</p>}
        <p className="muted">Checked just now by recalculating every seal. {v.waitingToBeSealed} newer entries are not sealed yet. This proves that sealed entries were not changed. It does not prove that every real payment was entered; bank reconciliation does that.</p>
        <label htmlFor="saved">Did you save a seal earlier? Paste it to check that history was not rebuilt</label>
        <input id="saved" value={saved} onChange={(e) => setSaved(e.target.value)} />
        {s.length === 64 && (hit ? <p role="status" data-testid="saved-ok">✓ That is seal {hit.sealNo} of {hit.sealedAt.slice(0, 10)}.</p> : <p className="err" role="alert">✗ That seal is not in this chain.</p>)}
        <table><thead><tr><th>Seal</th><th>Date</th><th>Entries</th><th>Fingerprint</th></tr></thead><tbody>{[...v.seals].reverse().slice(0, 30).map((x) => <tr key={x.sealNo} data-testid="seal-row"><td>{x.sealNo}</td><td>{x.sealedAt.slice(0, 10)}</td><td>{x.fromSeq}–{x.toSeq}</td><td style={{ overflowWrap: 'anywhere' }}><code>{x.hash}</code></td></tr>)}</tbody></table>
      </>}
    </section>
  );
}
