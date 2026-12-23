'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError } from '@/lib/api';
import { useApp } from '@/lib/session';
import { Billing, type Field } from './billing';
import { CoverQuestion } from './cover-question';

interface Pol { input: Record<string, unknown>; changeable: Field[]; id: string; number: string | null; status: string; line: string; premiumPaisa: number; productName?: { en: string; bn?: string }; insurer?: string; regulatorId?: string; ecardToken?: string; freeLookUntil?: string; endsAt?: string; uwReason?: string; payments: { id: string; status: string; receipt?: { number: string } | null }[] }

export default function Policies() {
  const { session, ready, locale } = useApp();
  const router = useRouter();
  const [rows, setRows] = useState<Pol[]>([]); const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const token = session?.accessToken ?? null;
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  const load = useCallback(async () => { if (token) try { setRows(await api<Pol[]>('/v1/me/policies', { token })); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Network error'); } }, [token]);
  useEffect(() => { void load(); }, [load]);
  if (!session) return null;
  const pay = async (id: string) => { const i = await api<{ redirectUrl: string }>(`/v1/me/policies/${id}/pay`, { body: { provider: 'BKASH' }, token }); router.push(i.redirectUrl); };
  const cancel = async (id: string) => { try { await api(`/v1/me/policies/${id}/cancel`, { method: 'POST', body: {}, token }); setMsg('Cancelled and refunded in full (free-look).'); await load(); } catch (e) { setErr(e instanceof ApiError ? e.message : 'Network error'); } };
  return (
    <>
      <h1>{locale === 'bn' ? 'আমার পলিসি' : 'My policies'}</h1>
      {msg && <p role="status">{msg}</p>}{err && <p className="err" role="alert">{err}</p>}
      {rows.length === 0 && <p className="muted">No policies yet.</p>}
      {rows.map((p) => (
        <article className="card" key={p.id} data-testid="policy">
          <h2>{p.productName?.[locale] ?? p.productName?.en} <span className="chip" data-testid="status">{p.status}</span></h2>
          <div className="muted">{p.insurer} · {p.line} · {formatTaka(p.premiumPaisa, locale)}</div>
          {p.number && <div>Policy no. <strong data-testid="number">{p.number}</strong> · Regulator ID {p.regulatorId}</div>}
          {p.payments.filter((x) => x.receipt).map((x) => <div key={x.id} className="muted">e-receipt {x.receipt!.number} ({x.status})</div>)}
          {p.ecardToken && <div className="muted">e-card token {p.ecardToken} · <a href={`/verify/${p.number}`}>verify</a></div>}
          {p.status === 'UW_REFERRED' && <p className="muted">Under review by the underwriter.</p>}
          <div className="row" style={{ marginTop: '.5rem' }}>
            {p.status === 'PAYMENT_PENDING' && <button className="primary" onClick={() => void pay(p.id)}>Pay now</button>}
            {p.status === 'IN_FORCE' && p.freeLookUntil && new Date(p.freeLookUntil) > new Date() && <button onClick={() => void cancel(p.id)}>Cancel (free-look refund)</button>}
          </div>
          {p.number && <p><a href={`/wording/policy/${p.id}`} data-testid="wording-link">{locale === 'bn' ? 'আমার পলিসির শর্ত পড়ুন' : 'Read my policy'}</a></p>}
          {p.status === 'LAPSED' && <p className="err">{locale === 'bn' ? 'কিস্তি না দেওয়ায় এই পলিসি শেষ হয়ে গেছে। আবার কভার চাইলে নতুন পলিসি কিনুন।' : 'This policy ended because an instalment was not paid. To be covered again, please buy a new policy.'}</p>}
          {p.number && <Billing key={`${p.id}-${JSON.stringify(p.input)}`} policyId={p.id} input={p.input} fields={p.changeable} onChange={() => void load()} />}
          {p.status === 'IN_FORCE' && <CoverQuestion policyId={p.id} token={token} locale={locale} />}
        </article>
      ))}
    </>
  );
}
