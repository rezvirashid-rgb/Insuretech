'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError } from '@/lib/api';
import { useApp } from '@/lib/session';
import { ClaimTools, type ClaimExtras } from './claim-tools';
import { Stat, Status, Words, words } from '@/components/ui';

interface PA { id: string; status: string; diagnosis: string; memberName: string; estimatePaisa: number; request: { recommendedPaisa: number } }
interface Claim extends Omit<ClaimExtras, 'details'> { id: string; claimNo: string; status: string; kind: string; claimedPaisa: number; eligiblePaisa: number; approvedPaisa: number; slaDueAt: string; findings: { code: string; message: string; severity: string }[]; signals?: Signal[]; details?: ClaimExtras['details'] & { investigation?: string; summary?: string; extraction?: { mismatch: boolean; fields: { name: string; value: unknown; confidence: number }[] } }; lines?: { id: string; description: string; claimedPaisa: number; eligiblePaisa: number; reasonCode: string | null }[]; tasks: { level: number; requiredRole: string; status: string }[]; events?: { status: string; at: string }[]; disbursements?: { id: string; status: string; amountPaisa: number }[] }
interface Signal { id: string; code: string; severity: string; status: string; explanation: string }
interface Metrics { total: number; byStatus: Record<string, number>; settlementRatio: number | null; avgTatHours: number | null; slaBreaches: number; openClaims: number }

export default function Claims() {
  const { session, ready } = useApp();
  const router = useRouter();
  const [pas, setPas] = useState<PA[]>([]); const [claims, setClaims] = useState<Claim[]>([]); const [sel, setSel] = useState<Claim | null>(null);
  const [override, setOverride] = useState(''); const [m, setM] = useState<Metrics | null>(null); const [err, setErr] = useState(''); const [msg, setMsg] = useState(''); const [recon, setRecon] = useState('');
  const t = session?.accessToken ?? null;
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  const fail = (e: unknown) => { setErr(e instanceof ApiError ? e.message : 'Network error'); setMsg(''); };
  const load = useCallback(async () => {
    if (!t) return;
    try { setPas(await api<PA[]>('/v1/tenant/preauths', { token: t })); setClaims(await api<Claim[]>('/v1/tenant/claims', { token: t })); setM(await api<Metrics>('/v1/tenant/claims/metrics', { token: t })); } catch (e) { fail(e); }
  }, [t]);
  useEffect(() => { void load(); }, [load]);
  if (!session) return null;
  const open = (id: string) => api<Claim>(`/v1/tenant/claims/${id}`, { token: t }).then(setSel).catch(fail);
  const act = (p: Promise<unknown>, ok: string, id?: string) => { setErr(''); void p.then(async () => { setMsg(ok); await load(); if (id) await open(id); }).catch(fail); };
  const post = (path: string, body: unknown = {}) => api(`/v1/tenant/${path}`, { method: 'POST', body, token: t });
  return (
    <>
      <section className="card">
        <h1>Claims</h1>
        {err && <p className="err" role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}
        {m && <div className="stats" data-testid="metrics"><Stat label="Claims" value={m.total} /><Stat label="Open" value={m.openClaims} /><Stat label="Settlement ratio" value={m.settlementRatio === null ? '—' : Math.round(m.settlementRatio * 100) + '%'} /><Stat label="Average time" value={m.avgTatHours === null ? '—' : m.avgTatHours.toFixed(1) + ' h'} /><Stat label="Past deadline" value={m.slaBreaches} tone={m.slaBreaches ? 'bad' : ''} /></div>}
      </section>
      <section className="card"><h2>Pre-authorisations</h2>
        <table><tbody>{pas.map((p) => <tr key={p.id} data-testid="pa-row"><td>{p.memberName}</td><td>{p.diagnosis}</td><td>{formatTaka(p.estimatePaisa)}</td><td><Status v={p.status} /></td>
          <td>{p.status === 'REQUESTED' && <><button className="primary" data-testid="pa-approve" onClick={() => act(post(`preauths/${p.id}/decide`, { decision: 'APPROVE', note: 'Within cover and limits' }), 'Pre-authorisation approved')}>Approve {formatTaka(p.request.recommendedPaisa)}</button> <button onClick={() => act(post(`preauths/${p.id}/decide`, { decision: 'DENY', note: 'Not covered' }), 'Denied')}>Deny</button></>}</td></tr>)}</tbody></table>
      </section>
      <section className="card"><h2>Claim queue</h2>
        <table><thead><tr><th>Claim</th><th>Kind</th><th>Claimed</th><th>Eligible</th><th>Status</th></tr></thead>
          <tbody>{claims.map((c) => <tr key={c.id}><td><button className="link" onClick={() => void open(c.id)} data-testid="open-claim">{c.claimNo}</button></td><td><Words v={c.kind} /></td><td>{formatTaka(c.claimedPaisa)}</td><td>{formatTaka(c.eligiblePaisa)}</td><td><Status v={c.status} /></td></tr>)}</tbody></table>
        <div className="row" style={{ marginTop: '.5rem' }}><button onClick={() => void api<{ clean: boolean; matched: number }>('/v1/tenant/recon/run', { method: 'POST', body: {}, token: t }).then((r) => setRecon(`Reconciliation: ${r.matched} matched, ${r.clean ? 'no breaks' : 'BREAKS FOUND'}`)).catch(fail)}>Run reconciliation</button><span data-testid="recon">{recon}</span></div>
      </section>
      {sel && (
        <section className="card" data-testid="claim-detail">
          <h2>{sel.claimNo} <Status v={sel.status} data-testid="claim-status" /></h2>
          <p>{sel.details?.summary}</p>
          {sel.details?.extraction && <p className="muted">Document AI: {sel.details.extraction.fields.map((f) => `${f.name} ${Math.round(f.confidence * 100)}%`).join(' · ')}{sel.details.extraction.mismatch ? ' · TOTAL MISMATCH' : ''}. Human confirmation required.</p>}
          <table><thead><tr><th>Item</th><th>Billed</th><th>Eligible</th><th>Reason</th></tr></thead><tbody>{sel.lines?.map((l) => <tr key={l.id}><td>{l.description}</td><td>{formatTaka(l.claimedPaisa)}</td><td>{formatTaka(l.eligiblePaisa)}</td><td>{l.reasonCode ?? ''}</td></tr>)}</tbody></table>
          {sel.signals && sel.signals.length > 0 && <div data-testid="signals"><h3>Fraud and anomaly signals</h3><ul>{sel.signals.map((x) => <li key={x.id}><Status v={x.severity} /> <strong>{x.code}</strong> ({words(x.status).toLowerCase()}): {x.explanation}</li>)}</ul>
            {sel.signals.some((x) => x.severity === 'HIGH' && x.status === 'OPEN') && <><label htmlFor="ov">Override note (required to approve with an open HIGH signal)</label><input id="ov" data-testid="override" style={{ width: '100%' }} value={override} onChange={(e) => setOverride(e.target.value)} /></>}</div>}
          <div className="row">
            {sel.kind === 'MOTOR' && sel.status === 'UNDER_REVIEW' && <button data-testid="assign-survey" onClick={() => act(post(`claims/${sel.id}/assign-survey`), 'Surveyor assigned', sel.id)}>Assign surveyor</button>}
            {sel.kind === 'DEATH' && sel.details?.investigation === 'PENDING' && <><button data-testid="inv-clear" onClick={() => act(post(`claims/${sel.id}/investigation`, { outcome: 'CLEARED', note: 'Hospital records verified' }), 'Investigation cleared', sel.id)}>Investigation: cleared</button><button onClick={() => act(post(`claims/${sel.id}/investigation`, { outcome: 'REPUDIATED', note: 'Material non-disclosure' }), 'Claim repudiated', sel.id)}>Investigation: repudiate</button></>}
          </div>
          <ClaimTools key={sel.id} claim={sel} onChange={async () => { await load(); await open(sel.id); }} />
          <p className="muted">Approval levels: {sel.tasks.map((x) => `${x.level}. ${words(x.requiredRole)} (${words(x.status).toLowerCase()})`).join(' → ')} · SLA due {sel.slaDueAt.slice(0, 16).replace('T', ' ')}</p>
          <div className="row">
            {sel.status === 'APPROVAL_PENDING' && <><button className="primary" data-testid="approve" onClick={() => act(post(`claims/${sel.id}/approve`, { note: 'Verified', ...(override ? { overrideNote: override } : {}) }), 'Approval recorded', sel.id)}>Approve</button><button onClick={() => act(post(`claims/${sel.id}/reject`, { reason: 'Rejected after review' }), 'Rejected', sel.id)}>Reject</button></>}
            {sel.disbursements?.map((d) => <span key={d.id}>
              {d.status === 'PENDING_INSTRUCTION' && <button data-testid="instruct" onClick={() => act(post(`disbursements/${d.id}/instruct`), 'Payment instructed', sel.id)}>Instruct payout {formatTaka(d.amountPaisa)}</button>}
              {d.status === 'PENDING_RELEASE' && <button className="primary" data-testid="release" onClick={() => act(post(`disbursements/${d.id}/release`), 'Released. The claim shows Paid when the money has arrived.', sel.id)}>Release payout</button>}
              {d.status === 'SENDING' && <span className="chip info">On its way, not confirmed yet</span>}
              {d.status === 'RELEASED' && <span className="chip ok">Paid {formatTaka(d.amountPaisa)}</span>}</span>)}
          </div>
          <ol>{sel.events?.map((e, i) => <li key={i}><Words v={e.status} /> · {e.at.slice(0, 16).replace('T', ' ')}</li>)}</ol>
        </section>
      )}
    </>
  );
}
