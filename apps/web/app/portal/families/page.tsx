'use client';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { day, useDesk } from '@/lib/desk';
import { level } from '@/components/climate';
import { Status } from '@/components/ui';

interface L { en: string; bn?: string }
interface Choice { code: string; name: L; danger: string; payouts: { value: string; label: L }[]; areas: { code: string; name: L; startsAt: string; endsAt: string; line: number; closed: L | null }[] }
interface Cover { id: string; number: string | null; status: string; premiumPaisa: number; startsAt: string | null; endsAt: string | null; input: Record<string, string>; count: number; families: { memberNo: string; name: string; mobile: string; walletProvider: string; walletAccount: string }[] }
const SAMPLE = 'member_no,name,mobile,wallet_company,wallet_number\n' + Array.from({ length: 5 }, (_, i) => `F${String(i + 1).padStart(3, '0')},Demo Family ${i + 1},+88018220000${String(i + 11)},BKASH,`).join('\n');

/** An organisation covers many families in one area. They pay nothing and get the money directly. */
export default function Families() {
  const d = useDesk(), { session, get, post, run, router, err, msg, busy } = d;
  const [list, setList] = useState<Choice[]>([]); const [mine, setMine] = useState<Cover[] | null>(null); const [f, setF] = useState({ code: '', area: '', payout: 'T10' }); const [csv, setCsv] = useState(SAMPLE); const [agreed, setAgreed] = useState(false); const [help, setHelp] = useState({ memberNo: '', story: '' });
  const load = useCallback(async () => { const c = await get<Choice[]>('/v1/tenant/climate/choices'); setList(c); setF((o) => (o.code ? o : { code: c[0]?.code ?? '', area: c[0]?.areas[0]?.code ?? '', payout: 'T10' })); setMine(await get<Cover[]>('/v1/tenant/family-policies')); }, [get]);
  useEffect(() => { if (session) void run(load); }, [session, load, run]);
  if (!session) return null;
  const p = list.find((x) => x.code === f.code), a = p?.areas.find((x) => x.code === f.area), name = (c: Cover) => list.flatMap((x) => x.areas).find((x) => Object.values(c.input).includes(x.code))?.name.en ?? '';
  return (
    <>
      <section className="card"><h1>Families and floods</h1><p className="muted">Cover many families in one area. They pay nothing. If the line is crossed, the money goes straight to each family’s own wallet, never through you.</p>
        {err && <p className="err" role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}
        <div className="grid">
          <div><label htmlFor="code">Cover</label><select id="code" value={f.code} onChange={(e) => setF({ ...f, code: e.target.value, area: list.find((x) => x.code === e.target.value)?.areas[0]?.code ?? '' })}>{list.map((x) => <option key={x.code} value={x.code}>{x.name.en}</option>)}</select></div>
          <div><label htmlFor="area">Area</label><select id="area" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })}>{p?.areas.map((x) => <option key={x.code} value={x.code}>{x.name.en}</option>)}</select></div>
          <div><label htmlFor="payout">Amount for each family</label><select id="payout" value={f.payout} onChange={(e) => setF({ ...f, payout: e.target.value })}>{p?.payouts.map((x) => <option key={x.value} value={x.value}>{x.label.en}</option>)}</select></div>
        </div>
        {p && a && <p>Pays when {p.danger === 'FLOOD' ? 'the river' : 'the shaking'} crosses {level(p.danger, a.line)}. Cover runs {day(a.startsAt)} to {day(new Date(Date.parse(a.endsAt) - 1).toISOString())}. A family can have damage and get nothing if the line is not crossed.</p>}
        {a?.closed && <p className="err" data-testid="area-closed">{a.closed.en}</p>}
        <label htmlFor="fam">Families, one on each line. Without a wallet number we use the mobile number.</label>
        <textarea id="fam" rows={7} style={{ width: '100%', fontFamily: 'monospace' }} value={csv} onChange={(e) => setCsv(e.target.value)} />
        <label className="check"><input type="checkbox" id="agreed" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />These families know about this cover and agreed that we use their number.</label>
        <div className="row" style={{ marginTop: '.8rem' }}><button className="primary" data-testid="cover-families" disabled={busy || !agreed || !!a?.closed} onClick={() => void run(async () => { await post('/v1/tenant/family-policies', { csv, ...f, familiesAgreed: true }); setAgreed(false); await load(); }, 'The list is accepted. We keep the places for three days. Cover starts after you pay.')}>Check the list and get a price</button></div>
      </section>
      {mine?.length === 0 && <section className="card"><p>You have not covered any families yet.</p></section>}
      {mine?.map((c) => <section className="card" key={c.id} data-testid="family-policy"><h2>{name(c)}: {c.count.toLocaleString('en-GB')} families</h2><p><Status v={c.status} /> {c.number} · {formatTaka(c.premiumPaisa)}{c.startsAt && c.endsAt ? ` · ${day(c.startsAt)} to ${day(new Date(Date.parse(c.endsAt) - 1).toISOString())}` : ''}</p>
        {c.status === 'PAYMENT_PENDING' && <button className="primary" disabled={busy} data-testid="pay-families" onClick={() => void run(async () => router.push((await post<{ redirectUrl: string }>(`/v1/tenant/group-policies/${c.id}/pay`, { provider: 'SSLCOMMERZ' })).redirectUrl))}>Pay {formatTaka(c.premiumPaisa)}</button>}
        {c.status === 'IN_FORCE' && <details><summary>Ask the help fund for a family that was hit and got nothing</summary>
          <label htmlFor={`hm-${c.id}`}>Family number</label><input id={`hm-${c.id}`} value={help.memberNo} onChange={(e) => setHelp({ ...help, memberNo: e.target.value })} />
          <label htmlFor={`hs-${c.id}`}>What happened</label><input id={`hs-${c.id}`} value={help.story} onChange={(e) => setHelp({ ...help, story: e.target.value })} />
          <button data-testid="family-help" disabled={busy || !help.memberNo || help.story.trim().length < 10} onClick={() => void run(async () => { await post('/v1/tenant/family-help', { policyId: c.id, ...help }); setHelp({ memberNo: '', story: '' }); }, 'Sent. A person at the insurer decides.')}>Send</button></details>}
        <details><summary>The families{c.count > c.families.length ? `, first ${c.families.length}` : ''}</summary><div className="scroll"><table><thead><tr><th>No.</th><th>Name</th><th>Mobile</th><th>Money goes to</th></tr></thead><tbody>{c.families.map((m) => <tr key={m.memberNo}><td>{m.memberNo}</td><td>{m.name}</td><td>{m.mobile}</td><td>{m.walletProvider} {m.walletAccount}</td></tr>)}</tbody></table></div></details></section>)}
    </>
  );
}
