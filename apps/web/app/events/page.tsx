'use client';
import { useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api } from '@/lib/api';
import { level } from '@/components/climate';
import { useApp } from '@/lib/session';

interface L { en: string; bn?: string }
interface Ev { insurer: string; no: number; danger: string; areaName: L; station: string; openedAt: string; stages: { name: L; at: string; value: number; line: number }[]; families: number; paidPaisa: number; approvedPaisa: number }

/** For anyone: what was measured, which line it crossed and what was paid. No names. */
export default function PublicEvents() {
  const { locale } = useApp(), bn = locale === 'bn'; const [list, setList] = useState<Ev[] | null>(null); const [err, setErr] = useState('');
  useEffect(() => { void api<Ev[]>('/v1/public/climate/events').then(setList).catch(() => setErr(bn ? 'নেটওয়ার্কে সমস্যা হয়েছে' : 'Network error')); }, [bn]);
  const s = (x: L) => (bn && x.bn) || x.en, n = (v: number) => v.toLocaleString(bn ? 'bn-BD' : 'en-GB'), money = (v: number) => formatTaka(v, bn ? 'bn' : 'en');
  const when = (v: string) => new Date(v).toLocaleString(bn ? 'bn-BD' : 'en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  return (
    <>
      <section className="card"><h1>{bn ? 'বন্যা ও ভূমিকম্পের পরিশোধ' : 'Flood and earthquake payments'}</h1><p className="muted">{bn ? 'কী মাপা হয়েছে, কোন সীমা পার হয়েছে, আর কত দেওয়া হয়েছে। কোনো নাম দেখানো হয় না। সব তথ্য বানানো।' : 'What was measured, which line it crossed and what was paid. No names are shown. All data is invented.'}</p>{err && <p className="err" role="alert">{err}</p>}</section>
      {list?.length === 0 && <section className="card"><p>{bn ? 'এখনও কোনো সীমা পার হয়নি।' : 'No line has been crossed yet.'}</p></section>}
      {list?.map((e) => <section className="card" key={`${e.insurer}${e.no}`} data-testid="public-event"><h2>{s(e.areaName)}: {e.danger === 'FLOOD' ? (bn ? 'বন্যা' : 'flood') : bn ? 'ভূমিকম্প' : 'earthquake'}</h2>
        <p className="muted">{e.insurer}</p>
        <ul>{e.stages.map((x) => <li key={x.name.en}>{s(x.name)}. {when(x.at)}: {bn ? 'পাঠ' : 'reading'} {level(e.danger, x.value, bn)}, {bn ? 'সীমা' : 'line'} {level(e.danger, x.line, bn)}</li>)}</ul>
        <p><strong>{bn ? `${n(e.families)}টি পরিবার, ওয়ালেটে পৌঁছেছে ${money(e.paidPaisa)} (অনুমোদিত ${money(e.approvedPaisa)})` : `${n(e.families)} families. ${money(e.paidPaisa)} has arrived in wallets, of ${money(e.approvedPaisa)} approved.`}</strong></p></section>)}
    </>
  );
}
