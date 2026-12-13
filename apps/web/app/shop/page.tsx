'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError } from '@/lib/api';
import { useApp } from '@/lib/session';

interface L10n { en: string; bn?: string }
interface Field { key: string; label: L10n; type: 'integer' | 'number' | 'money' | 'enum' | 'boolean'; required: boolean; min?: number; max?: number; options?: { value: string; label: L10n }[]; default?: string | number | boolean; help?: L10n }
interface Cover { code: string; name: L10n; limit: number | null; waitingDays: number; optional: boolean }
interface Result {
  quoteId: string; productCode: string; name: L10n; description?: string; takaful: boolean; insurer: { code: string; name: string; nameBn?: string };
  status: 'OK' | 'INVALID_INPUT' | 'INELIGIBLE' | 'RATING_ERROR'; violations: { id: string; message: L10n }[];
  premium: { total: number; breakdown: { id: string; label: L10n; amount: number }[] } | null;
  underwriting: { decision: string; reason: L10n | null } | null; coverages: Cover[]; exclusions: { code: string; text: L10n }[];
}
const LINES = [{ v: 'HEALTH', en: 'Health', bn: 'স্বাস্থ্য' }, { v: 'MOTOR', en: 'Motor', bn: 'মোটর' }, { v: 'LIFE', en: 'Life', bn: 'জীবন' }];

export default function Shop() {
  const { session, ready, locale } = useApp();
  const router = useRouter();
  const [line, setLine] = useState('HEALTH');
  const [fields, setFields] = useState<Field[]>([]);
  const [values, setValues] = useState<Record<string, string | boolean>>({});
  const [results, setResults] = useState<Result[] | null>(null);
  const [error, setError] = useState('');
  const [chat, setChat] = useState(''); const [chatOut, setChatOut] = useState<{ reply: string; quotes: { quoteId: string }[] } | null>(null);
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
    catch (e) { setError(e instanceof ApiError ? e.message : 'Network error'); }
  };
  const ask = async () => { try { setChatOut(await api('/v1/assistant/chat', { body: { message: chat }, token: session.accessToken })); } catch (e) { setError(e instanceof ApiError ? e.message : 'Network error'); } };
  const shown = (results ?? []).filter((r) => r.status !== 'INVALID_INPUT');
  const hidden = (results ?? []).length - shown.length;

  return (
    <>
      <section className="card">
        <h1>{locale === 'bn' ? 'বীমা তুলনা করুন' : 'Compare insurance'}</h1>
        <div className="seg" role="group" aria-label="Line of business">
          {LINES.map((x) => <button key={x.v} className={line === x.v ? 'on' : ''} aria-pressed={line === x.v} onClick={() => setLine(x.v)}>{locale === 'bn' ? x.bn : x.en}</button>)}
        </div>
        <div className="grid" style={{ marginTop: '.5rem' }}>
          {fields.map((f) => (
            <div key={f.key}>
              <label htmlFor={`f-${f.key}`}>{l(f.label)}{f.type === 'money' ? ' (Tk)' : ''}</label>
              {f.type === 'enum' ? (
                <select id={`f-${f.key}`} value={String(values[f.key] ?? '')} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })}>
                  <option value="">—</option>{f.options?.map((o) => <option key={o.value} value={o.value}>{l(o.label)}</option>)}
                </select>
              ) : f.type === 'boolean' ? (
                <input id={`f-${f.key}`} type="checkbox" style={{ width: 'auto' }} checked={!!values[f.key]} onChange={(e) => setValues({ ...values, [f.key]: e.target.checked })} />
              ) : (
                <input id={`f-${f.key}`} inputMode="numeric" value={String(values[f.key] ?? '')} onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
              )}
              {f.help && <small className="muted">{l(f.help)}</small>}
            </div>
          ))}
        </div>
        <div className="row" style={{ marginTop: '.75rem' }}>
          <button className="primary" onClick={() => void submit()}>{locale === 'bn' ? 'কোট দেখুন' : 'Get quotes'}</button>
        </div>
        {error && <p className="err" role="alert">{error}</p>}
        <p className="muted">{locale === 'bn' ? 'দৃষ্টান্তমূলক হার — প্রকৃত এক্চুয়ারিয়াল হার নয়।' : 'Illustrative rates only — not actuarial. Synthetic insurers.'}</p>
      </section>

      <section className="card">
        <h2>{locale === 'bn' ? 'এআই সহকারী' : 'AI assistant'}</h2>
        <div className="row"><input aria-label="Ask the assistant" style={{ flex: 1 }} value={chat} placeholder={locale === 'bn' ? 'যেমন: স্বাস্থ্য বীমা ৩৫ বছর' : 'e.g. health insurance, 35 years old'} onChange={(e) => setChat(e.target.value)} /><button onClick={() => void ask()}>{locale === 'bn' ? 'পাঠান' : 'Ask'}</button></div>
        {chatOut && <pre data-testid="assistant-reply" style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit' }}>{chatOut.reply}</pre>}
        <p className="muted">Answers come only from the live catalogue. A human adviser makes underwriting decisions.</p>
      </section>
      {results && shown.length === 0 && <p className="muted" role="status">{locale === 'bn' ? 'কোনো পণ্য পাওয়া যায়নি।' : 'No matching products.'}</p>}
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(300px,1fr))' }}>
        {shown.map((r) => (
          <article className="card" key={r.quoteId} data-testid={`quote-${r.productCode}`}>
            <div className="muted">{locale === 'bn' && r.insurer.nameBn ? r.insurer.nameBn : r.insurer.name}</div>
            <h2>{l(r.name)} {r.takaful && <span className="chip">Takaful</span>}</h2>
            {r.status === 'OK' && r.premium ? (
              <>
                <div style={{ fontSize: '1.6rem', fontWeight: 700 }} data-testid="premium">{formatTaka(r.premium.total, locale)}</div>
                <table><tbody>{r.premium.breakdown.map((b) => <tr key={b.id}><td>{l(b.label)}</td><td style={{ textAlign: 'right' }}>{formatTaka(b.amount, locale)}</td></tr>)}</tbody></table>
                {r.underwriting?.decision !== 'ACCEPT' && r.underwriting && <p className="muted" role="note">⚠ {r.underwriting.decision}: {l(r.underwriting.reason ?? undefined)}</p>}
                <h3 style={{ fontSize: '.9rem' }}>{locale === 'bn' ? 'কভারেজ' : 'Cover'}</h3>
                <ul>{r.coverages.map((c) => <li key={c.code}>{l(c.name)}{c.limit ? ` — ${formatTaka(c.limit, locale)}` : ''}{c.waitingDays ? ` (${c.waitingDays}d wait)` : ''}</li>)}</ul>
                <Link className="navlink" href={`/buy/${r.quoteId}`} data-testid={`buy-${r.productCode}`} style={{ display: 'inline-block', margin: '.5rem 0', padding: '.45rem .9rem', background: 'var(--brand)', color: '#fff', borderRadius: 8, textDecoration: 'none' }}>{locale === 'bn' ? 'কিনুন' : 'Buy'}</Link>
                {r.exclusions.length > 0 && <details><summary>{locale === 'bn' ? 'বহির্ভূত' : 'Exclusions'}</summary><ul>{r.exclusions.map((x) => <li key={x.code}>{l(x.text)}</li>)}</ul></details>}
              </>
            ) : (
              <p className="muted">{r.status === 'INELIGIBLE' ? r.violations.map((v) => l(v.message)).join('; ') : r.status}</p>
            )}
          </article>
        ))}
      </div>
      {hidden > 0 && <p className="muted">{hidden} {locale === 'bn' ? 'টি পণ্য অন্য তথ্য চায়।' : 'product(s) need other details and are hidden.'}</p>}
    </>
  );
}
