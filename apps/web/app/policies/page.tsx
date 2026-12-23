'use client';
import { CarFront, HeartPulse, Umbrella, Waves } from 'lucide-react';
import { MyClimate, type MyCover } from '@/components/climate';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError } from '@/lib/api';
import { useApp } from '@/lib/session';
import { Billing, type Field } from './billing';
import { CoverQuestion } from './cover-question';
import { River, Status, words } from '@/components/ui';

interface Pol { climate?: MyCover; input: Record<string, unknown>; changeable: Field[]; id: string; number: string | null; status: string; line: string; premiumPaisa: number; productName?: { en: string; bn?: string }; insurer?: string; insurerBn?: string | null; regulatorId?: string; ecardToken?: string; freeLookUntil?: string; endsAt?: string; uwReason?: string; payments: { id: string; status: string; receipt?: { number: string } | null }[] }

const LINE_ICON: Record<string, ReactNode> = { HEALTH: <HeartPulse className="icon" aria-hidden="true" />, MOTOR: <CarFront className="icon" aria-hidden="true" />, LIFE: <Umbrella className="icon" aria-hidden="true" />, CLIMATE: <Waves className="icon" aria-hidden="true" /> };

export default function Policies() {
  const { session, ready, locale } = useApp(); const bn = locale === 'bn';
  const router = useRouter();
  const [rows, setRows] = useState<Pol[]>([]); const [err, setErr] = useState(''); const [msg, setMsg] = useState('');
  const token = session?.accessToken ?? null;
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  const load = useCallback(async () => { if (token) try { setRows(await api<Pol[]>('/v1/me/policies', { token })); } catch (e) { setErr(e instanceof ApiError ? e.message : bn ? 'নেটওয়ার্কে সমস্যা হয়েছে' : 'Network error'); } }, [token, bn]);
  useEffect(() => { void load(); }, [load]);
  if (!session) return null;
  const pay = async (id: string) => { const i = await api<{ redirectUrl: string }>(`/v1/me/policies/${id}/pay`, { body: { provider: 'BKASH' }, token }); router.push(i.redirectUrl); };
  const cancel = async (id: string) => { try { await api(`/v1/me/policies/${id}/cancel`, { method: 'POST', body: {}, token }); setMsg(bn ? 'বাতিল হয়েছে। পুরো টাকা ফেরত যাবে।' : 'Cancelled and refunded in full (free-look).'); await load(); } catch (e) { setErr(e instanceof ApiError ? e.message : bn ? 'নেটওয়ার্কে সমস্যা হয়েছে' : 'Network error'); } };
  return (
    <>
      <h1>{locale === 'bn' ? 'আমার পলিসি' : 'My policies'}</h1>
      {msg && <p role="status">{msg}</p>}{err && <p className="err" role="alert">{err}</p>}
      {rows.length === 0 && !err && <section className="card"><p>{locale === 'bn' ? 'এখনও কোনো পলিসি নেই।' : 'No policies yet.'}</p><Link className="btn primary" href="/shop">{locale === 'bn' ? 'বীমা তুলনা করুন' : 'Compare insurance'}</Link></section>}
      {rows.map((p) => (
        <article className="card policy" key={p.id} data-testid="policy">
          <header className="policy-head"><River />{LINE_ICON[p.line]}
            <div><h2>{p.productName?.[locale] ?? p.productName?.en}</h2><p>{(bn && p.insurerBn) || p.insurer} · {formatTaka(p.premiumPaisa, locale)} {p.climate?.danger === 'FLOOD' ? (bn ? 'এক মৌসুমে' : 'for the season') : bn ? 'বছরে' : 'a year'}</p>
              {p.number && <p className="no"><strong data-testid="number">{p.number}</strong></p>}</div>
            <Status v={p.status} data-testid="status" />
          </header>
          <div className="policy-body">
          {p.climate && <MyClimate c={p.climate} bn={bn} />}
          {p.regulatorId && <div className="muted">{locale === 'bn' ? 'নিয়ন্ত্রকের আইডি' : 'Regulator ID'} {p.regulatorId}{p.ecardToken && <> · {locale === 'bn' ? 'ই-কার্ড' : 'e-card'} {p.ecardToken} · <a href={`/verify/${p.number}`}>{locale === 'bn' ? 'যাচাই করুন' : 'verify'}</a></>}</div>}
          {p.payments.filter((x) => x.receipt).map((x) => <div key={x.id} className="muted">{locale === 'bn' ? 'রসিদ' : 'Receipt'} {x.receipt!.number} ({words(x.status, locale === 'bn').toLowerCase()})</div>)}
          {p.status === 'UW_REFERRED' && <p className="muted">{bn ? 'আন্ডাররাইটার আপনার আবেদন দেখছেন।' : 'Under review by the underwriter.'}</p>}
          <div className="row" style={{ marginTop: '.5rem' }}>
            {p.status === 'PAYMENT_PENDING' && <button className="primary" onClick={() => void pay(p.id)}>{bn ? 'এখনই পেমেন্ট করুন' : 'Pay now'}</button>}
            {p.status === 'IN_FORCE' && p.freeLookUntil && new Date(p.freeLookUntil) > new Date() && <button onClick={() => void cancel(p.id)}>{bn ? 'বাতিল করুন (পুরো টাকা ফেরত)' : 'Cancel (free-look refund)'}</button>}
          </div>
          {p.number && <p><a href={`/wording/policy/${p.id}`} data-testid="wording-link">{locale === 'bn' ? 'আমার পলিসির শর্ত পড়ুন' : 'Read my policy'}</a></p>}
          {p.status === 'LAPSED' && <p className="err">{locale === 'bn' ? 'কিস্তি না দেওয়ায় এই পলিসি শেষ হয়ে গেছে। আবার কভার চাইলে নতুন পলিসি কিনুন।' : 'This policy ended because an instalment was not paid. To be covered again, please buy a new policy.'}</p>}
          {p.number && <Billing key={`${p.id}-${JSON.stringify(p.input)}`} policyId={p.id} input={p.input} fields={p.changeable} onChange={() => void load()} />}
          {p.status === 'IN_FORCE' && <CoverQuestion policyId={p.id} token={token} locale={locale} />}
          </div>
        </article>
      ))}
    </>
  );
}
