'use client';
import { Check } from 'lucide-react';
import { ClimateOffer, type Offer } from '@/components/climate';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError } from '@/lib/api';
import { Talk } from '@/components/Talk';
import { CoverQuestion } from '../policies/cover-question';
import { useApp } from '@/lib/session';
import { words } from '@/components/ui';

interface L10n { en: string; bn?: string }
interface Field { key: string; label: L10n; type: 'integer' | 'number' | 'money' | 'enum' | 'boolean'; required: boolean; min?: number; max?: number; options?: { value: string; label: L10n }[]; default?: string | number | boolean; help?: L10n }
interface Cover { code: string; name: L10n; limit: number | null; waitingDays: number; optional: boolean }
interface Result {
  quoteId: string; productCode: string; name: L10n; description?: string; takaful: boolean; insurer: { code: string; name: string; nameBn?: string };
  status: 'OK' | 'INVALID_INPUT' | 'INELIGIBLE' | 'RATING_ERROR'; violations: { id: string; message: L10n }[];
  premium: { total: number; breakdown: { id: string; label: L10n; amount: number }[] } | null;
  underwriting: { decision: string; reason: L10n | null } | null; coverages: Cover[]; exclusions: { code: string; text: L10n }[]; climate?: Offer;
}
const LINES = [{ v: 'HEALTH', en: 'Health', bn: 'স্বাস্থ্য' }, { v: 'MOTOR', en: 'Motor', bn: 'মোটর' }, { v: 'LIFE', en: 'Life', bn: 'জীবন' }, { v: 'CLIMATE', en: 'Flood and earthquake', bn: 'বন্যা ও ভূমিকম্প' }];

export default function Shop() {
  const { session, ready, locale } = useApp();
  const router = useRouter();
  const [line, setLine] = useState('HEALTH');
  const [fields, setFields] = useState<Field[]>([]);
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [results, setResults] = useState<Result[] | null>(null);
  const [error, setError] = useState('');
  const l = (x?: L10n) => (x ? (locale === 'bn' && x.bn ? x.bn : x.en) : '');

  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  useEffect(() => {
    if (!session) return;
    setResults(null); setError('');
    api<Field[]>(`/v1/catalog/inputs?line=${line}`, { token: session.accessToken }).then((f) => {
      setFields(f);
      setValues(Object.fromEntries(f.filter((x) => x.default !== undefined).map((x) => [x.key, x.type === 'money' ? String(Number(x.default) / 100) : (x.default as string | boolean)])));
    }).catch((e) => setError(String(e.message)));
  }, [session, line]);

  if (!session) return null;
  const submit = async () => {
    setError('');
    const input: Record<string, unknown> = {};
    for (const f of fields) {
      const v = values[f.key];
      if (v === undefined || v === '') continue;
      input[f.key] = f.type === 'boolean' ? !!v : f.type === 'enum' ? v : f.type === 'money' ? Math.round(Number(v) * 100) : Number(v);
    }
    try { setResults(await api<Result[]>('/v1/catalog/quotes', { body: { line, input }, token: session.accessToken })); }
    catch (e) { setError(e instanceof ApiError ? e.message : locale === 'bn' ? 'নেটওয়ার্কে সমস্যা হয়েছে' : 'Network error'); }
  };
  const shown = (results ?? []).filter((r) => r.status !== 'INVALID_INPUT');
  const hidden = (results ?? []).length - shown.length;

  return (
    <>
      <section className="card">
        <h1>{locale === 'bn' ? 'বীমা তুলনা করুন' : 'Compare insurance'}</h1>
        <div className="seg" role="group" aria-label={locale === 'bn' ? 'বীমার ধরন' : 'Line of business'}>
          {LINES.map((x) => <button key={x.v} className={line === x.v ? 'on' : ''} aria-pressed={line === x.v} onClick={() => setLine(x.v)}>{locale === 'bn' ? x.bn : x.en}</button>)}
        </div>
        {line === 'CLIMATE' && <p className="muted">{locale === 'bn' ? 'যে কভার চান, শুধু তার এলাকা বেছে নিন।' : 'Choose an area only for the cover you want.'}</p>}
        <div className="grid" style={{ marginTop: '.5rem' }}>
          {fields.map((f) => (
            <div key={f.key}>
              {f.type !== 'boolean' && <label htmlFor={`f-${f.key}`}>{l(f.label)}{f.type === 'money' ? (locale === 'bn' ? ' (টাকা)' : ' (Tk)') : ''}</label>}
              {f.type === 'enum' ? (
                <select id={`f-${f.key}`} value={String(values[f.key] ?? '')} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}>
                  <option value="">—</option>{f.options?.map((o) => <option key={o.value} value={o.value}>{l(o.label)}</option>)}
                </select>
              ) : f.type === 'boolean' ? (
                <label className="check" htmlFor={`f-${f.key}`}><input id={`f-${f.key}`} type="checkbox" checked={!!values[f.key]} onChange={(e) => setValues({ ...values, [f.key]: e.target.checked })} />{l(f.label)}</label>
              ) : (
                <input id={`f-${f.key}`} inputMode="numeric" value={String(values[f.key] ?? '')} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
              )}
              {f.help && <small className="muted">{l(f.help)}</small>}
            </div>
          ))}
        </div>
        <div className="row" style={{ marginTop: '1rem' }}>
          <button className="primary" onClick={() => void submit()}>{locale === 'bn' ? 'কোট দেখুন' : 'Get quotes'}</button>
        </div>
        {error && <p className="err" role="alert">{error}</p>}
        <p className="muted">{locale === 'bn' ? 'দৃষ্টান্তমূলক হার — প্রকৃত এক্চুয়ারিয়াল হার নয়।' : 'Illustrative rates only — not actuarial. Synthetic insurers.'}</p>
      </section>

      <Talk agent="adviser" token={session.accessToken} bn={locale === 'bn'} title={locale === 'bn' ? 'এআই সহকারী' : 'AI assistant'} label={locale === 'bn' ? 'সহকারীকে জিজ্ঞাসা করুন' : 'Ask the assistant'} hint={locale === 'bn' ? 'যেমন: স্বাস্থ্য বীমা ৩৫ বছর' : 'e.g. health insurance, 35 years old'}
        extra={(m) => Array.isArray(m.data.quotes) && m.data.quotes.length > 0 && <div className="row" style={{ marginTop: '.4rem' }}>{(m.data.quotes as { quoteId: string; productName: string }[]).map((q, i) => <Link key={q.quoteId} className="chip" href={`/buy/${q.quoteId}`}>{locale === 'bn' ? 'কিনুন' : 'Buy'} {i + 1}: {q.productName}</Link>)}</div>} />
      {results && shown.length === 0 && <p className="muted" role="status">{locale === 'bn' ? 'কোনো পণ্য পাওয়া যায়নি।' : 'No matching products.'}</p>}
      <div className="cards">
        {shown.map((r) => (
          <article className="card" key={r.quoteId} data-testid={`quote-${r.productCode}`}>
            <div className="muted">{locale === 'bn' && r.insurer.nameBn ? r.insurer.nameBn : r.insurer.name}</div>
            <h2>{l(r.name)} {r.takaful && <span className="chip">{locale === 'bn' ? 'তাকাফুল' : 'Takaful'}</span>}</h2>
            {r.status === 'OK' && r.premium ? (
              <>
                <div className="price" data-testid="premium">{formatTaka(r.premium.total, locale)}</div>
                {r.underwriting?.decision !== 'ACCEPT' && r.underwriting && <p role="note">{words(r.underwriting.decision, locale === 'bn')}: {l(r.underwriting.reason ?? undefined)}</p>}
                <ul className="ticks" aria-label={locale === 'bn' ? 'কভারেজ' : 'Cover'}>{r.coverages.map((c) => <li key={c.code}><Check className="icon" aria-hidden="true" /><span>{l(c.name)}{c.limit ? `, ${formatTaka(c.limit, locale)}` : ''}{c.waitingDays ? <small>{locale === 'bn' ? `${c.waitingDays.toLocaleString('bn-BD')} দিন পর থেকে` : `Starts after ${c.waitingDays} days`}</small> : null}</span></li>)}</ul>
                {r.climate && <ClimateOffer o={r.climate} bn={locale === 'bn'} />}
                <div className="row" style={{ margin: '1rem 0 .75rem' }}>{r.climate && !r.climate.open ? null : <Link className="btn primary" href={`/buy/${r.quoteId}`} data-testid={`buy-${r.productCode}`}>{locale === 'bn' ? 'কিনুন' : 'Buy'}</Link>}
                  <a href={`/wording/quote/${r.quoteId}`} data-testid={`wording-${r.productCode}`}>{locale === 'bn' ? 'পুরো শর্ত পড়ুন' : 'Read the full policy'}</a></div>
                <details><summary>{locale === 'bn' ? 'দাম কীভাবে হলো' : 'How the price is made up'}</summary><table><tbody>{r.premium.breakdown.map((b) => <tr key={b.id}><td>{l(b.label)}</td><td className="num">{formatTaka(b.amount, locale)}</td></tr>)}</tbody></table></details>
                <CoverQuestion quoteId={r.quoteId} token={session.accessToken} locale={locale} />
                {r.exclusions.length > 0 && <details><summary>{locale === 'bn' ? 'বহির্ভূত' : 'Exclusions'}</summary><ul>{r.exclusions.map((x) => <li key={x.code}>{l(x.text)}</li>)}</ul></details>}
              </>
            ) : (
              <p className="muted">{r.status === 'INELIGIBLE' ? r.violations.map((v) => l(v.message)).join('; ') : words(r.status, locale === 'bn')}</p>
            )}
          </article>
        ))}
      </div>
      {hidden > 0 && <p className="muted">{locale === 'bn' ? hidden.toLocaleString('bn-BD') : hidden} {locale === 'bn' ? 'টি পণ্য অন্য তথ্য চায়।' : 'product(s) need other details and are hidden.'}</p>}
    </>
  );
}
