'use client';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { day, useDesk } from '@/lib/desk';
import { PriceOf, type Preview, type Statement } from '../../policies/billing';
import { Status, Words } from '@/components/ui';

interface Group { id: string; number: string | null; status: string; premiumPaisa: number; input: { plan: string; employees: number }; paymentFrequency: string }
interface Member { memberNo: string; name: string; age: number; ecardToken: string | null; joinedAt: string | null; leftAt: string | null; chargedToEnd: boolean }
interface Members { policy: { status: string; premiumPaisa: number; number: string | null }; members: Member[] }
const SAMPLE = 'member_no,name,age\n' + Array.from({ length: 10 }, (_, i) => `E${String(i + 1).padStart(3, '0')},Employee ${i + 1},${26 + i}`).join('\n');
/** "E011,Nadia,29" on each line. */
const rows = (s: string) => s.split('\n').map((l) => l.split(',').map((x) => x.trim())).filter((r) => r[0] && r[0].toLowerCase() !== 'member_no').map(([memberNo, name, age]) => ({ memberNo, name: name ?? '', age: Number(age) }));

export default function GroupPage() {
  const d = useDesk(), { session, get, post, run, router, err, msg, busy } = d;
  const [csv, setCsv] = useState(SAMPLE); const [plan, setPlan] = useState('BASIC'); const [often, setOften] = useState('ANNUAL');
  const [groups, setGroups] = useState<Group[]>([]); const [gid, setGid] = useState(''); const [data, setData] = useState<Members | null>(null); const [bill, setBill] = useState<Statement | null>(null);
  const [join, setJoin] = useState(''); const [leave, setLeave] = useState<string[]>([]); const [price, setPrice] = useState<Preview | null>(null);
  const open = useCallback(async (id: string) => { setGid(id); setPrice(null); setJoin(''); setLeave([]); setData(await get<Members>(`/v1/tenant/group-policies/${id}/members`)); setBill(await get<Statement>(`/v1/me/policies/${id}/billing`)); }, [get]);
  const load = useCallback(async (id?: string) => { const g = await get<Group[]>('/v1/tenant/group-policies'); setGroups(g); const pick = id ?? g[0]?.id; if (pick) await open(pick); }, [get, open]);
  useEffect(() => { if (session) void run(() => load()); }, [session, load, run]);
  if (!session) return null;
  const change = { add: rows(join), remove: leave }, some = change.add.length + leave.length > 0, pay = (path: string) => run(async () => router.push((await post<{ redirectUrl: string }>(path, { provider: 'SSLCOMMERZ' })).redirectUrl));
  return (
    <>
      <section className="card">
        <h1>Group health</h1>
        {err && <p className="err" role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}
        {groups.length > 0 && <div className="row">{groups.map((g) => <button key={g.id} className={g.id === gid ? 'primary' : ''} data-testid="group" onClick={() => void run(() => open(g.id))}>{g.number ?? 'New group'} · {g.input.plan} · {g.input.employees} people · <Words v={g.status} /></button>)}</div>}
        <details open={groups.length === 0}><summary>Start a new group policy</summary>
          <label htmlFor="csv">Employees (CSV: member_no,name,age)</label>
          <textarea id="csv" rows={8} style={{ width: '100%', fontFamily: 'monospace' }} value={csv} onChange={(e) => setCsv(e.target.value)} />
          <div className="row" style={{ marginTop: '.5rem' }}>
            <select aria-label="Plan" value={plan} onChange={(e) => setPlan(e.target.value)}><option>BASIC</option><option>STANDARD</option><option>PREMIUM</option></select>
            <select aria-label="Payment" value={often} onChange={(e) => setOften(e.target.value)}><option value="ANNUAL">Pay for the year</option><option value="QUARTERLY">Pay every 3 months</option></select>
            <button className="primary" disabled={busy} onClick={() => void run(async () => load((await post<{ id: string }>('/v1/tenant/group-policies', { csv, plan, paymentFrequency: often })).id), 'Group policy created. Pay the invoice to start the cover.')}>Create group policy</button>
          </div></details>
      </section>
      {data && <section className="card">
        <p data-testid="group-status"><Status v={data.policy.status} />{' '} {data.members.filter((m) => !m.leftAt).length} members · {formatTaka(data.policy.premiumPaisa)} a year</p>
        {data.policy.status === 'PAYMENT_PENDING' && <button className="primary" disabled={busy} onClick={() => void pay(`/v1/tenant/group-policies/${gid}/pay`)}>Pay invoice</button>}
        {bill?.next && <p data-testid="next-payment" className={bill.next.overdue ? 'err' : ''}>{bill.next.overdue ? `Instalment ${bill.next.seq} is overdue. Cover ends on ${day(bill.next.graceEndsAt)} if it is not paid.` : `Next payment ${formatTaka(bill.next.amountPaisa)} on ${day(bill.next.dueAt)}.`} <button disabled={busy} onClick={() => void pay(`/v1/me/obligations/${bill.next!.id}/pay`)}>Pay now</button></p>}
        {bill?.change && <p role="status" data-testid="pending-change">{bill.change.status === 'REFERRED' ? 'Your change is with our underwriter.' : `Your change is ready. Pay ${formatTaka(bill.change.deltaPaisa)} by ${day(bill.change.validUntil)} to start it.`} {bill.change.obligationId && <button className="primary" disabled={busy} data-testid="pay-change" onClick={() => void pay(`/v1/me/obligations/${bill.change!.obligationId}/pay`)}>Pay and start</button>}</p>}
        <div className="scroll"><table><thead><tr><th>No.</th><th>Name</th><th>Age</th><th>e-card</th><th>Leaving</th></tr></thead><tbody>{data.members.map((m) => <tr key={m.memberNo} data-testid="member"><td>{m.memberNo}</td><td>{m.name}</td><td>{m.age}</td><td>{m.leftAt ? `Left ${day(m.leftAt)}${m.chargedToEnd ? ', charged until the year ends' : ''}` : m.ecardToken ?? '— after payment'}</td><td>{!m.leftAt && data.policy.status === 'IN_FORCE' && <input type="checkbox" style={{ width: 'auto' }} aria-label={`${m.name} leaves`} checked={leave.includes(m.memberNo)} onChange={(e) => { setPrice(null); setLeave(e.target.checked ? [...leave, m.memberNo] : leave.filter((x) => x !== m.memberNo)); }} />}</td></tr>)}</tbody></table></div>
        {data.policy.status === 'IN_FORCE' && <><label htmlFor="join">People joining (member_no,name,age on each line)</label><textarea id="join" rows={2} style={{ width: '100%', fontFamily: 'monospace' }} value={join} onChange={(e) => { setPrice(null); setJoin(e.target.value); }} />
          <div className="row" style={{ marginTop: '.5rem' }}><button disabled={busy || !some} data-testid="preview-change" onClick={() => void run(async () => setPrice(await post<Preview>(`/v1/tenant/group-policies/${gid}/changes/preview`, change)))}>Show the price</button>
            {price && price.decision !== 'DECLINE' && <button className="primary" disabled={busy} data-testid="confirm-change" onClick={() => void run(async () => { await post(`/v1/tenant/group-policies/${gid}/changes`, change); await load(gid); }, 'The change is saved.')}>Confirm the change</button>}</div>
          {price && <PriceOf p={price} d={d} />}
          <p className="muted">An employee who claimed this year stays in the price until the year ends. HR never sees what an employee claimed for.</p></>}
      </section>}
    </>
  );
}
