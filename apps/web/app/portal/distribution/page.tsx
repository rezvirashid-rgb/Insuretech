'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { api, ApiError } from '@/lib/api';
import { useApp } from '@/lib/session';
import { Status, Words, words } from '@/components/ui';

interface Rule { line: string; allowed: boolean; firstYearBps: number; renewalBps: number; reason: string | null }
interface Prof { id: string; type: string; licenceNo: string; licenceExpiry: string; insurer: { name: string; code: string }; rules: Rule[] }
interface Sale { id: string; number: string | null; status: string; line: string; premiumPaisa: number; channel: string }
interface Line { id: string; kind: string; policyNumber: string | null; amountPaisa: number; rateBps: number; note: string | null }
interface Quote { quoteId: string; name: { en: string }; insurer: { code: string; name: string }; status: string; premium: { total: number } | null }
const LINES = ['HEALTH', 'MOTOR', 'LIFE'] as const;

/** Seller workspace for life agents, bank relationship managers and brokers (assisted-digital sales and commission statement). */
export default function Distribution() {
  const { session, ready } = useApp();
  const router = useRouter();
  const [prof, setProf] = useState<Prof[]>([]); const [sales, setSales] = useState<Sale[]>([]); const [st, setSt] = useState<{ lines: Line[]; totalPaisa: number } | null>(null);
  const [mobile, setMobile] = useState('+8801700000019'); const [line, setLine] = useState<(typeof LINES)[number]>('HEALTH'); const [age, setAge] = useState('35');
  const [quotes, setQuotes] = useState<Quote[]>([]); const [err, setErr] = useState(''); const [msg, setMsg] = useState(''); const [pay, setPay] = useState('');
  const t = session?.accessToken ?? null;
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  const fail = (e: unknown) => { setErr(e instanceof ApiError ? `${e.message}${e.body?.reason ? ': ' + e.body.reason : ''}` : 'Network error'); setMsg(''); };
  const load = useCallback(async () => { if (!t) return; try { setProf(await api<Prof[]>('/v1/intermediary/profile', { token: t })); setSales(await api<Sale[]>('/v1/intermediary/sales', { token: t })); setSt(await api('/v1/intermediary/statement', { token: t })); } catch (e) { fail(e); } }, [t]);
  useEffect(() => { void load(); }, [load]);
  if (!session) return null;
  const input = () => (line === 'HEALTH' ? { age: Number(age), plan: 'SILVER' } : line === 'LIFE' ? { age: Number(age), sumAssured: 250000000, termYears: 20 } : { vehicleValue: 150000000, vehicleAgeYears: 3, engineCc: 1500 });
  const getQuotes = () => { setErr(''); setPay(''); void api<Quote[]>('/v1/catalog/quotes', { body: { line, input: input() }, token: t }).then((q) => setQuotes(q.filter((x) => x.status === 'OK'))).catch(fail); };
  const sell = (q: Quote) => {
    setErr(''); setPay('');
    const insured = line === 'MOTOR' ? { registration: 'DHAKA-METRO-GA-' + Date.now().toString().slice(-6), chassis: 'CH' + Date.now() } : line === 'HEALTH' ? { members: [{ name: 'Customer' }] } : {};
    const nominees = line === 'LIFE' ? [{ name: 'Nominee Person', relation: 'SPOUSE', sharePct: 100 }] : [];
    void api<{ id: string }>('/v1/intermediary/sales', { body: { customerMobile: mobile, quoteId: q.quoteId, nid: '1990123456789', dob: '1990-05-01', insured, nominees, consentAccepted: true, customerConfirmed: true }, token: t })
      .then((p) => api<{ providerRef: string; redirectUrl: string }>(`/v1/intermediary/sales/${p.id}/pay`, { body: { provider: 'BKASH' }, token: t }))
      .then((i) => { setMsg('Sale created. The customer confirms and pays on their phone.'); setPay(i.redirectUrl); return load(); }).catch(fail);
  };
  const types = prof.map((p) => p.type).join(', ');
  return (
    <>
      <h1>Sales and commissions</h1>
      {err && <p className="err" role="alert" data-testid="sale-error">{err}</p>}{msg && <p role="status">{msg}</p>}
      <section className="card"><h2>My authorisations ({types})</h2>
        <table><thead><tr><th>Insurer</th><th>Type</th><th>Licence</th><th>Commission rules</th></tr></thead><tbody>{prof.map((p) => <tr key={p.id} data-testid="auth-row"><td>{p.insurer?.name}</td><td>{p.type}</td><td>{p.licenceNo}</td>
          <td>{p.rules.map((r) => <span key={r.line} className="chip" title={r.reason ?? ''}>{r.line}: {r.allowed ? `${r.firstYearBps / 100}% / ${r.renewalBps / 100}%` : 'not permitted'}</span>)}</td></tr>)}</tbody></table>
      </section>
      <section className="card"><h2>Assisted sale (customer confirms and pays on their phone)</h2>
        <div className="row"><label htmlFor="cm">Customer mobile</label><input id="cm" value={mobile} onChange={(e) => setMobile(e.target.value)} />
          <label htmlFor="ln">Line</label><select id="ln" value={line} onChange={(e) => setLine(e.target.value as typeof line)}>{LINES.map((l) => <option key={l} value={l}>{words(l)}</option>)}</select>
          {line !== 'MOTOR' && <><label htmlFor="ag">Age</label><input id="ag" value={age} onChange={(e) => setAge(e.target.value)} style={{ width: '4rem' }} /></>}
          <button data-testid="get-quotes" onClick={getQuotes}>Get quotes</button></div>
        <table><tbody>{quotes.map((q) => <tr key={q.quoteId}><td>{q.insurer.name}</td><td>{q.name.en}</td><td>{q.premium ? formatTaka(q.premium.total) : ''}</td><td><button className="primary" data-testid={`sell-${q.insurer.code}`} onClick={() => sell(q)}>Sell</button></td></tr>)}</tbody></table>
        {pay && <p data-testid="pay-link">Payment link for the customer: <a href={pay}>{pay}</a></p>}
      </section>
      <section className="card"><h2>My sales</h2>
        <table><tbody>{sales.map((s) => <tr key={s.id} data-testid="sale-row"><td>{s.number ?? '—'}</td><td>{s.line}</td><td>{formatTaka(s.premiumPaisa)}</td><td><Status v={s.status} /></td></tr>)}</tbody></table></section>
      <section className="card"><h2>Commission statement {st && <span className="chip" data-testid="commission-total">Total {formatTaka(st.totalPaisa)}</span>}</h2>
        <table><tbody>{st?.lines.map((l) => <tr key={l.id} data-testid="commission-row"><td><Words v={l.kind} /></td><td>{l.policyNumber}</td><td>{l.rateBps / 100}%</td><td>{formatTaka(l.amountPaisa)}</td><td className="muted">{l.note}</td></tr>)}</tbody></table></section>
    </>
  );
}
