'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError } from '@/lib/api';
import { useApp } from '@/lib/session';

interface Pol { id: string; number: string | null; status: string; line: string; productName?: { en: string } }
interface Cl { id: string; claimNo: string; kind: string; status: string; claimedPaisa: number; approvedPaisa: number; details?: { contestable?: boolean } }
interface Cp { id: string; category: string; status: string; level: number; slaDueAt: string; description: string }
const CATEGORIES = ['CLAIM_REJECTED', 'CLAIM_DELAY', 'PAYMENT', 'POLICY_SERVICE', 'MIS_SELLING', 'OTHER'];
// A tiny deterministic "photo": the demo hashes the file name; a real app would hash the image bytes.
const hash = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))).map((b) => b.toString(16).padStart(2, '0')).join('');

export default function MyClaims() {
  const { session, ready } = useApp();
  const router = useRouter();
  const [garages, setGarages] = useState<{ id: string; name: string }[]>([]); const [garageId, setGarageId] = useState(''); const [pols, setPols] = useState<Pol[]>([]); const [claims, setClaims] = useState<Cl[]>([]); const [cps, setCps] = useState<Cp[]>([]);
  const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const [polId, setPolId] = useState(''); const [desc, setDesc] = useState('Rear-ended at a junction'); const [photo, setPhoto] = useState('rear-bumper.jpg');
  const [lifeNo, setLifeNo] = useState(''); const [nominee, setNominee] = useState(''); const [cause, setCause] = useState('Cardiac arrest');
  const [cClaim, setCClaim] = useState(''); const [cCat, setCCat] = useState('CLAIM_REJECTED'); const [cText, setCText] = useState('I disagree with this decision');
  const token = session?.accessToken ?? null;
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  const fail = (e: unknown) => { setErr(e instanceof ApiError ? e.message : 'Network error'); setMsg(''); };
  const load = useCallback(async () => { if (!token) return; try { setPols(await api<Pol[]>('/v1/me/policies', { token })); setClaims(await api<Cl[]>('/v1/me/claims', { token })); setCps(await api<Cp[]>('/v1/me/complaints', { token })); setGarages(await api('/v1/me/garages', { token })); } catch (e) { fail(e); } }, [token]);
  useEffect(() => { void load(); }, [load]);
  if (!session) return null;
  const motor = pols.filter((p) => p.line === 'MOTOR' && p.status === 'IN_FORCE');
  const now = () => new Date().toISOString();
  const fnol = async () => { setErr(''); try { await api('/v1/me/motor-claims', { body: { policyId: polId || motor[0]?.id, lossDate: now(), description: desc, location: { lat: 23.78, lng: 90.41 }, photos: [{ name: photo, sha256: await hash(photo) }], garageOrgId: garageId || garages[0]?.id }, token }); setMsg('Accident reported. A surveyor will be assigned.'); await load(); } catch (e) { fail(e); } };
  const death = () => { setErr(''); void api('/v1/me/death-claims', { body: { policyNumber: lifeNo, nomineeName: nominee, deathDate: now(), cause, documents: ['DEATH_CERTIFICATE', 'NOMINEE_NID', 'CLAIM_FORM'] }, token }).then(() => { setMsg('Death claim filed.'); return load(); }).catch(fail); };
  const complain = () => { setErr(''); void api('/v1/me/complaints', { body: { claimId: cClaim || claims[0]?.id, category: cCat, description: cText }, token }).then(() => { setMsg('Complaint raised. You will hear back within 72 hours.'); return load(); }).catch(fail); };
  return (
    <>
      <h1>My claims</h1>
      {err && <p className="err" role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}
      <section className="card"><h2>Claims</h2>
        {claims.length === 0 && <p className="muted">No claims yet.</p>}
        <table><tbody>{claims.map((c) => <tr key={c.id} data-testid="my-claim"><td>{c.claimNo}</td><td>{c.kind}</td><td>{formatTaka(c.claimedPaisa)}</td><td>{formatTaka(c.approvedPaisa)}</td><td><span className="chip">{c.status}</span></td></tr>)}</tbody></table>
      </section>
      {motor.length > 0 && <section className="card"><h2>Report a motor accident</h2>
        <label htmlFor="mp">Policy</label><select id="mp" value={polId} onChange={(e) => setPolId(e.target.value)}>{motor.map((p) => <option key={p.id} value={p.id}>{p.number} · {p.productName?.en}</option>)}</select>
        <label htmlFor="md">What happened</label><input id="md" value={desc} onChange={(e) => setDesc(e.target.value)} style={{ width: '100%' }} />
        <label htmlFor="mg">Repair garage</label><select id="mg" value={garageId} onChange={(e) => setGarageId(e.target.value)}>{garages.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
        <label htmlFor="mph">Photo (file name)</label><input id="mph" value={photo} onChange={(e) => setPhoto(e.target.value)} />
        <div className="row" style={{ marginTop: '.5rem' }}><button className="primary" data-testid="fnol" onClick={() => void fnol()}>Submit claim (FNOL)</button></div>
      </section>}
      <section className="card"><h2>File a death claim (nominee)</h2>
        <div className="row"><input aria-label="Policy number" placeholder="Policy number" value={lifeNo} onChange={(e) => setLifeNo(e.target.value)} /><input aria-label="Nominee name" placeholder="Your name as nominee" value={nominee} onChange={(e) => setNominee(e.target.value)} /><input aria-label="Cause" value={cause} onChange={(e) => setCause(e.target.value)} /><button onClick={death}>File</button></div>
        <p className="muted">Death within 2 years of the start date triggers an insurer investigation before approval.</p>
      </section>
      <section className="card"><h2>Complaints</h2>
        <div className="row"><select aria-label="Claim" value={cClaim} onChange={(e) => setCClaim(e.target.value)}>{claims.map((c) => <option key={c.id} value={c.id}>{c.claimNo} ({c.status})</option>)}</select>
          <select aria-label="Category" value={cCat} onChange={(e) => setCCat(e.target.value)}>{CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
          <input aria-label="Complaint" style={{ flex: 1 }} value={cText} onChange={(e) => setCText(e.target.value)} /><button data-testid="complain" onClick={complain}>Raise complaint</button></div>
        <table><tbody>{cps.map((c) => <tr key={c.id} data-testid="my-complaint"><td>{c.category}</td><td>{c.description}</td><td><span className="chip">{c.status} · L{c.level}</span></td><td className="muted">due {c.slaDueAt.slice(0, 16).replace('T', ' ')}</td></tr>)}</tbody></table>
      </section>
    </>
  );
}
