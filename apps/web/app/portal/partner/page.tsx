'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError } from '@/lib/api';
import { Talk } from '@/components/Talk';
import { useApp } from '@/lib/session';
import { Status } from '@/components/ui';

interface Asg { id: string; status: string; claimNo?: string; description?: string }
interface GClaim { id: string; claimNo: string; status: string; vehicle?: string; estimateSubmitted: boolean; approvedPaisa: number; paymentStatus?: string | null }
const hash = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))).map((b) => b.toString(16).padStart(2, '0')).join('');

/** Surveyor and garage work-queues; the page shows whichever the signed-in organisation can use. */
export default function Partner() {
  const { session, ready, locale } = useApp();
  const router = useRouter();
  const roles = session?.memberships.find((m) => m.id === session.activeMembershipId)?.roles ?? session?.memberships[0]?.roles ?? [];
  const surveyor = roles.includes('SURVEYOR'), garage = roles.includes('GARAGE_USER');
  const [asg, setAsg] = useState<Asg[]>([]); const [gc, setGc] = useState<GClaim[]>([]);
  const [assessed, setAssessed] = useState('80000'); const [notes, setNotes] = useState('Bumper and boot panel damaged'); const [parts, setParts] = useState('70000'); const [labour, setLabour] = useState('40000');
  const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const t = session?.accessToken ?? null;
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  const fail = (e: unknown) => { setErr(e instanceof ApiError ? e.message : 'Network error'); setMsg(''); };
  const load = useCallback(async () => { if (!t) return; try { if (surveyor) setAsg(await api<Asg[]>('/v1/surveyor/assignments', { token: t })); if (garage) setGc(await api<GClaim[]>('/v1/garage/claims', { token: t })); } catch (e) { fail(e); } }, [t, surveyor, garage]);
  useEffect(() => { void load(); }, [load]);
  if (!session) return null;
  const report = async (id: string) => { setErr(''); try { await api(`/v1/surveyor/assignments/${id}/report`, { body: { assessedPaisa: Math.round(Number(assessed) * 100), notes, photos: [{ name: 'survey-1.jpg', sha256: await hash(`survey-${id}`), lat: 23.78, lng: 90.41, takenAt: new Date().toISOString() }] }, token: t }); setMsg('Survey report submitted'); await load(); } catch (e) { fail(e); } };
  const estimate = (id: string) => { setErr(''); void api(`/v1/garage/claims/${id}/estimate`, { body: { items: [{ type: 'PART', description: 'Bumper and panels', amountPaisa: Math.round(Number(parts) * 100) }, { type: 'LABOUR', description: 'Repair labour', amountPaisa: Math.round(Number(labour) * 100) }] }, token: t }).then(() => { setMsg('Estimate submitted'); return load(); }).catch(fail); };
  return (
    <>
      <h1>{surveyor ? 'Surveyor' : 'Garage'} work queue</h1>
      {err && <p className="err" role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}
      {surveyor && <section className="card"><h2>Assigned surveys</h2>
        <div className="row"><label htmlFor="as">Assessed loss (Tk)</label><input id="as" value={assessed} onChange={(e) => setAssessed(e.target.value)} style={{ width: '8rem' }} /><input aria-label="Notes" value={notes} onChange={(e) => setNotes(e.target.value)} style={{ flex: 1 }} /></div>
        <table><tbody>{asg.map((a) => <tr key={a.id} data-testid="assignment"><td>{a.claimNo}</td><td>{a.description}</td><td><Status v={a.status} /></td><td>{a.status === 'ASSIGNED' && <button className="primary" data-testid="report" onClick={() => void report(a.id)}>Submit geotagged report</button>}</td></tr>)}</tbody></table></section>}
      {garage && <section className="card"><h2>Repair jobs</h2>
        <div className="row"><label htmlFor="pa">Parts (Tk)</label><input id="pa" value={parts} onChange={(e) => setParts(e.target.value)} style={{ width: '8rem' }} /><label htmlFor="la">Labour (Tk)</label><input id="la" value={labour} onChange={(e) => setLabour(e.target.value)} style={{ width: '8rem' }} /></div>
        <table><tbody>{gc.map((c) => <tr key={c.id} data-testid="garage-claim"><td>{c.claimNo}</td><td>{c.vehicle}</td><td><Status v={c.status} /></td><td>{c.estimateSubmitted ? <span className="muted">Estimate sent{c.approvedPaisa ? ` · approved ${formatTaka(c.approvedPaisa)}` : ''}</span> : <button className="primary" data-testid="estimate" onClick={() => estimate(c.id)}>Submit estimate</button>}</td><td>{c.paymentStatus ?? ''}</td></tr>)}</tbody></table></section>}
      {garage && <Talk agent="partner_desk" token={t} bn={locale === 'bn'} title={locale === 'bn' ? 'পার্টনার ডেস্ক' : 'Partner desk'} label="Ask the partner desk" hint={locale === 'bn' ? 'যেমন: CLM-… এর জন্য সার্ভেয়ার পাঠান' : 'e.g. Please send a surveyor for CLM-… tomorrow'} />}
    </>
  );
}
