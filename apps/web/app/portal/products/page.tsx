'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError } from '@/lib/api';
import { useApp } from '@/lib/session';
import { ReplayReport, type Replay } from '@/components/replay';
import { Status, Words } from '@/components/ui';

interface VerSummary { id: string; versionNo: number; status: string; name: { en: string; bn?: string } }
interface Prod { id: string; code: string; line: string; versions: VerSummary[] }
interface Detail {
  id: string; status: string; versionNo: number; baseVersionId: string | null; overrides: unknown; changeNote: string | null; reviewNote: string | null;
  definition: { code: string; name: { en: string }; inputs: { key: string; default?: unknown }[]; coverages: { code: string; name: { en: string }; limit?: number | null }[] };
  testCases: { id: string; name: string; input: unknown; expect: unknown }[];
}
interface Run { total: number; passed: number; failed: number; results: { name: string; passed: boolean; failures: string[] }[] }

const ACTIONS: Record<string, { label: string; to: string[] }[]> = {
  DRAFT: [{ label: 'submit', to: [] }],
  IN_REVIEW: [{ label: 'approve', to: [] }, { label: 'reject', to: [] }],
  APPROVED: [{ label: 'publish', to: [] }],
  LIVE: [{ label: 'suspend', to: [] }],
  SUSPENDED: [{ label: 'resume', to: [] }, { label: 'retire', to: [] }],
};

export default function Products() {
  const { session, ready } = useApp();
  const router = useRouter();
  const [prods, setProds] = useState<Prod[]>([]);
  const [sel, setSel] = useState<Detail | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [overrides, setOverrides] = useState('{}');
  const [preview, setPreview] = useState('{"age":35,"plan":"SILVER"}');
  const [previewOut, setPreviewOut] = useState<unknown>(null);
  const [diff, setDiff] = useState<{ path: string; kind: string }[] | null>(null);
  const [replay, setReplay] = useState<Replay | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [cloneCode, setCloneCode] = useState('WOMEN_PLUS');
  const [ref, setRef] = useState('DEMO-REF-001');
  const token = session?.accessToken ?? null;

  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  const fail = (e: unknown) => { setErr(e instanceof ApiError ? e.message : 'Network error'); setMsg(''); };
  const load = useCallback(async () => { if (token) try { setProds(await api<Prod[]>('/v1/tenant/products', { token })); } catch (e) { fail(e); } }, [token]);
  useEffect(() => { void load(); }, [load]);
  const open = useCallback(async (id: string) => {
    if (!token) return;
    try {
      const d = await api<Detail>(`/v1/tenant/product-versions/${id}`, { token });
      setSel(d); setOverrides(JSON.stringify(d.overrides ?? {}, null, 2)); setRun(null); setDiff(null); setPreviewOut(null); setErr('');
      setReplay(d.status === 'APPROVED' ? (await api<Replay[]>(`/v1/tenant/product-versions/${id}/replays`, { token })).find((r) => r.current) ?? null : null);
    } catch (e) { fail(e); }
  }, [token]);

  if (!session) return null;
  const act = async (fn: () => Promise<unknown>, ok: string, reopen?: string) => {
    setErr(''); try { const r = await fn(); setMsg(ok); await load(); const id = reopen ?? (r as { id?: string })?.id ?? sel?.id; if (id) await open(id); } catch (e) { fail(e); }
  };
  const post = (path: string, body: unknown = {}) => api<{ id: string }>(`/v1/tenant/${path}`, { method: 'POST', body, token });

  return (
    <>
      <section className="card">
        <h1>Product configuration</h1>
        {msg && <p role="status">{msg}</p>}{err && <p className="err" role="alert">{err}</p>}
        <table>
          <thead><tr><th>Code</th><th>Line</th><th>Versions</th></tr></thead>
          <tbody>{prods.map((p) => (
            <tr key={p.id}><td>{p.code}</td><td><Words v={p.line} /></td>
              <td>{p.versions.map((v) => <button key={v.id} style={{ margin: '0 .35rem .35rem 0' }} onClick={() => void open(v.id)} data-testid={`ver-${p.code}-${v.versionNo}`}>v{v.versionNo} · <Words v={v.status} /></button>)}</td></tr>
          ))}</tbody>
        </table>
      </section>

      {sel && (
        <section className="card" data-testid="detail">
          <h2>{sel.definition.name.en} · v{sel.versionNo} <Status v={sel.status} /></h2>
          <p className="muted">{sel.changeNote}{sel.reviewNote ? ` · review: ${sel.reviewNote}` : ''}</p>

          <div className="row">
            {['APPROVED', 'LIVE', 'SUSPENDED'].includes(sel.status) && (<>
              <input style={{ width: '12rem' }} aria-label="New product code" value={cloneCode} onChange={(e) => setCloneCode(e.target.value.toUpperCase())} />
              <button onClick={() => void act(() => post(`product-versions/${sel.id}/clone`, { code: cloneCode, name: { en: cloneCode.split('_').map((w) => w[0] + w.slice(1).toLowerCase()).join(' ') } }), 'Cloned into a new draft')}>Clone as new product</button>
              <button onClick={() => void act(() => post(`product-versions/${sel.id}/revise`), 'New revision created')}>Revise</button>
            </>)}
            {(ACTIONS[sel.status] ?? []).map((a) => (
              <button key={a.label} disabled={a.label === 'publish' && !replay} className={a.label === 'approve' || a.label === 'publish' ? 'primary' : ''} data-testid={`act-${a.label}`}
                onClick={() => void act(() => post(`product-versions/${sel.id}/${a.label}`, { note: a.label === 'reject' ? 'Needs changes' : 'OK', ...(a.label === 'publish' ? { regulatoryApprovalRef: ref, replayId: replay?.id } : {}) }), `Action ${a.label} done`)}>{a.label}</button>
            ))}
            {sel.status === 'APPROVED' && <input style={{ width: '12rem' }} aria-label="Regulatory approval reference" value={ref} onChange={(e) => setRef(e.target.value)} />}
          </div>
          {sel.status === 'APPROVED' && <div data-testid="before-publish"><h3>Before publishing: what would this have done to our customers?</h3>
            {!replay && <p>Run it over our own past customers and read the result. Only then can this version be published.</p>}
            <button data-testid="replay-run" onClick={() => void api<Replay>(`/v1/tenant/product-versions/${sel.id}/replay`, { method: 'POST', body: {}, token }).then(setReplay).catch(fail)}>{replay ? 'Run it again' : 'Test it on past customers'}</button>
            {replay && <ReplayReport r={replay} />}</div>}

          {sel.status === 'DRAFT' && sel.baseVersionId && (<>
            <label htmlFor="ov">Overrides (JSON merged over the base; arrays keyed by <code>code</code>, <code>$remove: true</code> deletes)</label>
            <textarea id="ov" rows={8} style={{ width: '100%', fontFamily: 'monospace' }} value={overrides} onChange={(e) => setOverrides(e.target.value)} />
            <div className="row">
              <button onClick={() => { try { const o = JSON.parse(overrides); o.coverages = [...(o.coverages ?? []), { code: 'MATERNITY', name: { en: 'Maternity', bn: 'মাতৃত্ব' }, limit: 15000000, waitingDays: 270 }]; setOverrides(JSON.stringify(o, null, 2)); } catch { setErr('Overrides is not valid JSON'); } }}>+ Maternity cover</button>
              <button className="primary" data-testid="save-overrides" onClick={() => { let o: unknown; try { o = JSON.parse(overrides); } catch { setErr('Overrides is not valid JSON'); return; } void act(() => api(`/v1/tenant/product-versions/${sel.id}/overrides`, { method: 'PUT', body: { overrides: o }, token }), 'Overrides saved'); }}>Save overrides</button>
            </div>
          </>)}

          <p><a href={`/wording/draft/${sel.id}`} data-testid="draft-wording">Read the policy wording these rules produce</a></p>
          <h3>Coverage</h3>
          <ul>{sel.definition.coverages.map((c) => <li key={c.code}>{c.name.en}{c.limit ? ` — ${formatTaka(c.limit)}` : ''}</li>)}</ul>

          <h3>Tests ({sel.testCases.length})</h3>
          <div className="row">
            <button onClick={() => void api<Run>(`/v1/tenant/product-versions/${sel.id}/run-tests`, { method: 'POST', body: {}, token }).then(setRun).catch(fail)}>Run tests</button>
            {sel.baseVersionId && <button onClick={() => void api<{ changes: { path: string; kind: string }[] }>(`/v1/tenant/product-versions/${sel.id}/diff`, { token }).then((d) => setDiff(d.changes)).catch(fail)}>Diff vs base</button>}
          </div>
          {run && <p role="status" data-testid="test-result">{run.passed}/{run.total} passed{run.results.filter((r) => !r.passed).map((r) => <span key={r.name} className="err"> · {r.name}: {r.failures.join('; ')}</span>)}</p>}
          {diff && <ul data-testid="diff">{diff.map((d, i) => <li key={i}><Status v={d.kind} /> {d.path}</li>)}{diff.length === 0 && <li>No changes</li>}</ul>}

          <h3>Preview quote</h3>
          <textarea aria-label="Preview input" rows={2} style={{ width: '100%', fontFamily: 'monospace' }} value={preview} onChange={(e) => setPreview(e.target.value)} />
          <button onClick={() => { let i: unknown; try { i = JSON.parse(preview); } catch { setErr('Preview input is not valid JSON'); return; } void api(`/v1/tenant/product-versions/${sel.id}/preview-quote`, { method: 'POST', body: { input: i }, token }).then(setPreviewOut).catch(fail); }}>Preview</button>
          {previewOut != null && <pre style={{ overflow: 'auto', maxHeight: 260 }}>{JSON.stringify(previewOut, null, 2)}</pre>}
        </section>
      )}
    </>
  );
}
