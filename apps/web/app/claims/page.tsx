'use client';
import { FloodQuestions } from '@/components/flood';
import { MyRewards } from '@/components/rewards';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError } from '@/lib/api';
import { SignedPhoto } from '@/components/SignedPhoto';
import { Talk } from '@/components/Talk';
import { useApp } from '@/lib/session';
import { Status, Words, words } from '@/components/ui';

interface Pol { id: string; number: string | null; status: string; line: string; productName?: { en: string; bn?: string } }
interface Cl { id: string; claimNo: string; kind: string; status: string; claimedPaisa: number; approvedPaisa: number; policyId: string; details?: { contestable?: boolean; confirmation?: string; hospitalName?: string; summary?: string } }
interface Cp { id: string; category: string; status: string; level: number; slaDueAt: string; description: string }
const CATEGORIES = ['CLAIM_REJECTED', 'CLAIM_DELAY', 'PAYMENT', 'POLICY_SERVICE', 'MIS_SELLING', 'OTHER'];
// A tiny deterministic "photo": the demo hashes the file name; a real app would hash the image bytes.
const hash = async (s: string) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))).map((b) => b.toString(16).padStart(2, '0')).join('');

export default function MyClaims() {
  const { session, ready, locale } = useApp(); const bn = locale === 'bn'; const [shots, setShots] = useState<string[]>([]); const [bump, setBump] = useState(0);
  const router = useRouter();
  const [garages, setGarages] = useState<{ id: string; name: string }[]>([]); const [garageId, setGarageId] = useState(''); const [pols, setPols] = useState<Pol[]>([]); const [claims, setClaims] = useState<Cl[]>([]); const [cps, setCps] = useState<Cp[]>([]);
  const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const [polId, setPolId] = useState(''); const [descIn, setDesc] = useState<string | null>(null), desc = descIn ?? (bn ? 'মোড়ে পেছন থেকে ধাক্কা লেগেছে' : 'Rear-ended at a junction'); const [photo, setPhoto] = useState('rear-bumper.jpg');
  const [lifeNo, setLifeNo] = useState(''); const [nominee, setNominee] = useState(''); const [causeIn, setCause] = useState<string | null>(null), cause = causeIn ?? (bn ? 'হৃদরোগ' : 'Cardiac arrest');
  const [cClaim, setCClaim] = useState(''); const [cCat, setCCat] = useState('CLAIM_REJECTED'); const [cIn, setCText] = useState<string | null>(null), cText = cIn ?? (bn ? 'আমি এই সিদ্ধান্তে একমত নই' : 'I disagree with this decision');
  const token = session?.accessToken ?? null;
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  const fail = (e: unknown) => { setErr(e instanceof ApiError ? e.message : bn ? 'নেটওয়ার্কে সমস্যা হয়েছে' : 'Network error'); setMsg(''); };
  const load = useCallback(async () => { if (!token) return; try { setPols(await api<Pol[]>('/v1/me/policies', { token })); setClaims(await api<Cl[]>('/v1/me/claims', { token })); setCps(await api<Cp[]>('/v1/me/complaints', { token })); setGarages(await api('/v1/me/garages', { token })); } catch (e) { fail(e); } }, [token]);
  useEffect(() => { void load(); }, [load]);
  if (!session) return null;
  const motor = pols.filter((p) => p.line === 'MOTOR' && p.status === 'IN_FORCE');
  const now = () => new Date().toISOString();
  const fnol = async () => { setErr(''); try { await api('/v1/me/motor-claims', { body: { policyId: polId || motor[0]?.id, lossDate: now(), description: desc, location: { lat: 23.78, lng: 90.41 }, photos: shots.length ? [] : [{ name: photo, sha256: await hash(photo) }], captureIds: shots, garageOrgId: garageId || garages[0]?.id }, token }); setShots([]); setMsg(bn ? 'দুর্ঘটনার খবর পেয়েছি। একজন সার্ভেয়ার নিয়োগ হবে।' : 'Accident reported. A surveyor will be assigned.'); await load(); } catch (e) { fail(e); } };
  const death = () => { setErr(''); void api('/v1/me/death-claims', { body: { policyNumber: lifeNo, nomineeName: nominee, deathDate: now(), cause, documents: ['DEATH_CERTIFICATE', 'NOMINEE_NID', 'CLAIM_FORM'] }, token }).then(() => { setMsg(bn ? 'মৃত্যু দাবি জমা হয়েছে।' : 'Death claim filed.'); return load(); }).catch(fail); };
  const complain = () => { setErr(''); void api('/v1/me/complaints', { body: { claimId: cClaim || claims[0]?.id, category: cCat, description: cText }, token }).then(() => { setMsg(bn ? 'অভিযোগ জমা হয়েছে। ৭২ ঘণ্টার মধ্যে উত্তর পাবেন।' : 'Complaint raised. You will hear back within 72 hours.'); return load(); }).catch(fail); };
  const OPEN = ['INTIMATED', 'UNDER_REVIEW', 'APPROVAL_PENDING'], asked = claims.filter((c) => c.details?.confirmation === 'PENDING');
  const stay = (id: string, isMe: boolean) => { setErr(''); void api(`/v1/me/claims/${id}/confirm-stay`, { body: { isMe }, token }).then(() => { setMsg(isMe ? (bn ? 'ধন্যবাদ। আপনার দাবির কাজ চলছে।' : 'Thank you. We go on with your claim.') : bn ? 'এই দাবি বন্ধ করেছি। আমাদের একজন কর্মী বিষয়টি দেখবেন।' : 'We closed this claim and a person will look into it.'); setBump((x) => x + 1); return load(); }).catch(fail); };
  return (
    <>
      <h1>{bn ? 'আমার দাবি' : 'My claims'}</h1>
      {asked.map((c) => <section className="card" key={c.id} data-testid="confirm-stay"><h2>{bn ? 'এটি কি আপনি?' : 'Is this you?'}</h2>
        <p>{bn ? `একটি হাসপাতাল জানিয়েছে যে আপনি ভর্তি হয়েছেন। আমরা দাবি ${c.claimNo} খুলেছি।` : `A hospital told us you were admitted, so we opened claim ${c.claimNo} for you. You do not need to fill in any form.`}</p>
        <div className="row"><button className="primary" data-testid="stay-yes" onClick={() => stay(c.id, true)}>{bn ? 'হ্যাঁ, এটি আমি' : 'Yes, that is me'}</button><button data-testid="stay-no" onClick={() => stay(c.id, false)}>{bn ? 'আমি নই' : 'Not me'}</button></div></section>)}
      {err && <p className="err" role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}
      <FloodQuestions onChange={() => void load()} />
      <MyRewards />
      <Talk agent="claim_concierge" token={token} bn={bn} refresh={bump} onChange={() => void load()} title={bn ? 'দাবি সহকারী' : 'Claim helper'} label={bn ? 'কী হয়েছে বলুন' : 'Tell us what happened'} hint={bn ? 'যেমন: গতকাল ডেঙ্গু নিয়ে ভর্তি হয়েছি' : 'e.g. I was in hospital with dengue yesterday'} />
      <section className="card"><h2>{bn ? 'দাবি' : 'Claims'}</h2>
        {claims.length === 0 && <p className="muted">{bn ? 'এখনও কোনো দাবি নেই।' : 'No claims yet.'}</p>}
        <table className="stack"><tbody>{claims.map((c) => <tr key={c.id} data-testid="my-claim"><td>{c.claimNo}</td><td><Words v={c.kind} /></td><td><span className="muted">{bn ? 'দাবি' : 'Claimed'}</span> {formatTaka(c.claimedPaisa, locale)}</td><td><span className="muted">{bn ? 'অনুমোদিত' : 'Approved'}</span> {formatTaka(c.approvedPaisa, locale)}</td><td><Status v={c.status} /></td><td>{OPEN.includes(c.status) && <SignedPhoto policyId={c.policyId} token={token} bn={bn} label={bn ? 'ছবি যোগ করুন' : 'Add a signed photo'} onDone={async (id) => { await api(`/v1/me/claims/${c.id}/photos`, { body: { captureIds: [id] }, token }); }} />}</td></tr>)}</tbody></table>
      </section>
      {motor.length > 0 && <section className="card"><h2>{bn ? 'গাড়ি দুর্ঘটনা জানান' : 'Report a motor accident'}</h2>
        <label htmlFor="mp">{bn ? 'পলিসি' : 'Policy'}</label><select id="mp" value={polId} onChange={(e) => { setPolId(e.target.value); setShots([]); }}>{motor.map((p) => <option key={p.id} value={p.id}>{p.number} · {(bn && p.productName?.bn) || p.productName?.en}</option>)}</select>
        <label htmlFor="md">{bn ? 'কী হয়েছে' : 'What happened'}</label><input id="md" value={desc} onChange={(e) => setDesc(e.target.value)} />
        <label htmlFor="mg">{bn ? 'মেরামতের গ্যারেজ' : 'Repair garage'}</label><select id="mg" value={garageId} onChange={(e) => setGarageId(e.target.value)}>{garages.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}</select>
        <p>{bn ? 'ছবি' : 'Photos'}: {shots.length} {bn ? 'টি স্বাক্ষরিত' : 'signed'} <SignedPhoto key={polId || motor[0].id} policyId={polId || motor[0].id} token={token} bn={bn} onDone={(id) => setShots((s) => [...s, id])} /></p>
        {shots.length === 0 && <><label htmlFor="mph">{bn ? 'অথবা স্বাক্ষর ছাড়া ছবি (ফাইলের নাম)। কর্মীরা দেখবেন যে এটি স্বাক্ষরিত নয়।' : 'Or a photo without a signature (file name). Staff will see it as unsigned.'}</label><input id="mph" value={photo} onChange={(e) => setPhoto(e.target.value)} /></>}
        <div className="row" style={{ marginTop: '.5rem' }}><button className="primary" data-testid="fnol" onClick={() => void fnol()}>{bn ? 'দাবি জমা দিন' : 'Submit claim'}</button></div>
      </section>}
      <section className="card"><h2>{bn ? 'মৃত্যু দাবি (নমিনি)' : 'File a death claim (nominee)'}</h2>
        <div className="row"><input aria-label={bn ? 'পলিসি নম্বর' : 'Policy number'} placeholder={bn ? 'পলিসি নম্বর' : 'Policy number'} value={lifeNo} onChange={(e) => setLifeNo(e.target.value)} /><input aria-label={bn ? 'নমিনির নাম' : 'Nominee name'} placeholder={bn ? 'নমিনি হিসেবে আপনার নাম' : 'Your name as nominee'} value={nominee} onChange={(e) => setNominee(e.target.value)} /><input aria-label={bn ? 'মৃত্যুর কারণ' : 'Cause'} value={cause} onChange={(e) => setCause(e.target.value)} /><button onClick={death}>{bn ? 'জমা দিন' : 'File'}</button></div>
        <p className="muted">{bn ? 'পলিসি শুরুর ২ বছরের মধ্যে মৃত্যু হলে অনুমোদনের আগে বীমা কোম্পানি তদন্ত করে।' : 'Death within 2 years of the start date triggers an insurer investigation before approval.'}</p>
      </section>
      <section className="card"><h2>{bn ? 'অভিযোগ' : 'Complaints'}</h2>
        <div className="row"><select aria-label={bn ? 'দাবি' : 'Claim'} value={cClaim} onChange={(e) => setCClaim(e.target.value)}>{claims.map((c) => <option key={c.id} value={c.id}>{c.claimNo} ({words(c.status, bn)})</option>)}</select>
          <select aria-label={bn ? 'অভিযোগের ধরন' : 'Category'} value={cCat} onChange={(e) => setCCat(e.target.value)}>{CATEGORIES.map((c) => <option key={c} value={c}>{words(c, bn)}</option>)}</select>
          <input aria-label={bn ? 'অভিযোগ' : 'Complaint'} style={{ flex: 1 }} value={cText} onChange={(e) => setCText(e.target.value)} /><button data-testid="complain" disabled={!claims.length} onClick={complain}>{bn ? 'অভিযোগ করুন' : 'Raise complaint'}</button></div>
        <table className="stack"><tbody>{cps.map((c) => <tr key={c.id} data-testid="my-complaint"><td><Words v={c.category} /></td><td>{c.description}</td><td><Status v={c.status}> · {bn ? `ধাপ ${c.level.toLocaleString('bn-BD')}` : `L${c.level}`}</Status></td><td className="muted">{bn ? 'উত্তরের শেষ সময়' : 'due'} {new Date(c.slaDueAt).toLocaleString(bn ? 'bn-BD' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' })}</td></tr>)}</tbody></table>
      </section>
    </>
  );
}
