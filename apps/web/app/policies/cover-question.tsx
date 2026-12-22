'use client';
import { useState } from 'react';
import { api, ApiError } from '@/lib/api';

interface Ans { verdict: string; answer: string; clause: { code: string; text: string } | null; handoff: boolean; disclosure: string }
const LABEL: Record<string, [string, string]> = { LIKELY_COVERED: ['Likely covered', 'সম্ভবত আওতায়'], PARTLY_COVERED: ['Partly covered', 'আংশিক আওতায়'], NOT_COVERED_NOW: ['Not covered on that date', 'ওই তারিখে আওতায় নয়'], MAY_BE_EXCLUDED: ['May be excluded', 'আওতার বাইরে হতে পারে'], INFORMATION: ['Information', 'তথ্য'], ASK_A_PERSON: ['Please ask a person', 'একজন কর্মীকে জিজ্ঞাসা করুন'] };

/** "Would I be covered?": worked out by the rules that pay claims, with the clause shown. */
export function CoverQuestion({ policyId, token, locale }: { policyId: string; token: string | null; locale: 'en' | 'bn' }) {
  const bn = locale === 'bn'; const [q, setQ] = useState(''); const [on, setOn] = useState(''); const [a, setA] = useState<Ans | null>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [sent, setSent] = useState(false);
  const ask = async () => {
    setErr(''); setA(null); setSent(false); setBusy(true);
    try { setA(await api<Ans>(`/v1/me/policies/${policyId}/ask`, { body: { question: q, ...(on ? { onDate: on } : {}) }, token })); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Network error'); } finally { setBusy(false); }
  };
  const person = async () => { setErr(''); try { await api('/v1/me/complaints', { body: { policyId, category: 'POLICY_SERVICE', description: `Question for a person: ${q}` }, token }); setSent(true); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Network error'); } };
  return (
    <details style={{ marginTop: '.75rem' }} data-testid="cover-question">
      <summary>{bn ? 'আমি কি কভার পাব?' : 'Would I be covered?'}</summary>
      <form onSubmit={(e) => { e.preventDefault(); void ask(); }}>
        <label htmlFor={`q-${policyId}`}>{bn ? 'কী হয়েছে বা কী জানতে চান, নিজের ভাষায় লিখুন' : 'Describe the situation in your own words'}</label>
        <input id={`q-${policyId}`} value={q} maxLength={500} onChange={(e) => setQ(e.target.value)} placeholder={bn ? 'যেমন: ডেঙ্গু হলে হাসপাতালের খরচ পাব?' : 'e.g. Surgery that costs Tk 85,000'} />
        <label htmlFor={`d-${policyId}`}>{bn ? 'কোন তারিখে (না দিলে আজ)' : 'On which date (today if empty)'}</label>
        <div className="row"><input id={`d-${policyId}`} type="date" style={{ width: '11rem' }} value={on} onChange={(e) => setOn(e.target.value)} /><button className="primary" disabled={busy || q.trim().length < 3} data-testid="ask">{bn ? 'জিজ্ঞাসা করুন' : 'Ask'}</button></div>
      </form>
      {err && <p className="err" role="alert">{err}</p>}
      {a && <div role="status" data-testid="answer"><p><span className="chip" data-testid="verdict">{LABEL[a.verdict]?.[bn ? 1 : 0] ?? a.verdict}</span></p><p>{a.answer}</p>{a.clause && <p className="muted" data-testid="clause">{bn ? 'পলিসির ধারা' : 'Policy clause'}: {a.clause.text}</p>}<p className="muted">{a.disclosure}</p></div>}
      {(a || err) && (sent ? <p role="status" data-testid="sent-to-person">{bn ? 'আপনার প্রশ্ন আমাদের কর্মীদের কাছে পাঠানো হয়েছে। ৭২ ঘণ্টার মধ্যে উত্তর পাবেন।' : 'Sent to our staff. You will hear back within 72 hours.'}</p> : <button type="button" data-testid="ask-person" onClick={() => void person()}>{bn ? 'একজন কর্মীকে জিজ্ঞাসা করুন' : 'Ask a person instead'}</button>)}
    </details>
  );
}
