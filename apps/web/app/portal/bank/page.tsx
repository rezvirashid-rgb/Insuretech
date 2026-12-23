'use client';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { day, useDesk } from '@/lib/desk';
import { Messages, Sign } from '@/components/finance';
import { Stat, Status } from '@/components/ui';

interface Line { id: string; bookedAt: string; reference: string; description: string; amountPaisa: number; account: string; breakCode: string | null }
interface Cash { id: string; seq: number; at: string; description: string; amountPaisa: number; reference: string | null; policyNumber: string | null }
interface Bank { statements: { id: string; account: string; fileName: string; fromDate: string; toDate: string; lineCount: number }[]; counts: Record<string, number>; open: Line[]; missingAtBank: Cash[]; missingCount: number; missingPaisa: number }
interface Proposal { id: string; tool: string; subjectId: string; approverRoles: string[]; input: { entries: number[]; evidence: string[] } }
interface Journals { accounts: { code: string; name: string }[]; journals: { id: string; forDate: string; reason: string; status: string; bankLineId: string | null; lines: { account: string; debitPaisa: number; creditPaisa: number }[]; maker: string; makerUserId: string; checker: string | null }[] }
interface Read { read: number; proposed: number; lines: { lineId: string; verdict: string; why: string | null }[] }
const F = '/v1/tenant/finance', T = '/v1/tenant/agents/actions', CASH = '1000';
const AT: Record<string, string> = { BANK: 'Bank', BKASH: 'bKash', NAGAD: 'Nagad', ROCKET: 'Rocket', CARD: 'Cards' };
const AI: Record<string, string> = { BANK_CHARGE: 'Looks like a bank charge: write a journal', INTEREST: 'Looks like interest: write a journal', UNCLEAR: 'The AI worker is not sure: a person must look', BLOCKED: 'The AI worker was stopped by its limits' };

/** Does the bank agree with our books? Certain matches are automatic, the AI may propose, and a person decides. */
export default function BankPage() {
  const d = useDesk(), { session, get, post, run, can, busy } = d; const [b, setB] = useState<Bank | null>(null); const [props, setProps] = useState<Proposal[]>([]); const [j, setJ] = useState<Journals | null>(null); const [read, setRead] = useState<Read | null>(null);
  const [file, setFile] = useState<{ name: string; csv: string } | null>(null); const [account, setAccount] = useState('BANK'); const [open, setOpen] = useState<{ line: Line; how: 'MATCH' | 'JOURNAL' } | null>(null); const [free, setFree] = useState<Cash[]>([]); const [picked, setPicked] = useState<string[]>([]);
  const maker = can('FINANCE_MAKER'), finance = can('FINANCE_MAKER', 'FINANCE_CHECKER');
  const load = useCallback(async () => { setB(await get<Bank>(`${F}/bank`)); setJ(await get<Journals>(`${F}/journals`)); if (finance) setProps((await get<Proposal[]>(`${T}?status=PENDING_APPROVAL`)).filter((x) => x.tool === 'match_bank_line')); }, [get, finance]);
  useEffect(() => { if (session) void run(load); }, [session, load, run]);
  if (!session) return null;
  const act = (f: () => Promise<unknown>, done: string) => run(async () => { await f(); await load(); }, done);
  const pick = (line: Line, how: 'MATCH' | 'JOURNAL') => void run(async () => { setPicked([]); if (how === 'MATCH') setFree((await get<Cash[]>(`${F}/bank/free-entries`)).filter((c) => Math.sign(c.amountPaisa) === Math.sign(line.amountPaisa) && Math.abs(c.amountPaisa) <= Math.abs(line.amountPaisa))); setOpen({ line, how }); });
  const sum = free.filter((c) => picked.includes(c.id)).reduce((s, c) => s + c.amountPaisa, 0), nameOf = (code: string) => j?.accounts.find((a) => a.code === code)?.name ?? code;
  return (
    <>
      <section className="card"><h1>Bank</h1><p className="muted">A line is matched on its own only when the reference and the amount are exactly right. Everything else needs a person.</p><Messages d={d} />
        {b && <div className="stats" data-testid="bank-stats"><Stat label="Lines that agree" value={b.counts.MATCHED ?? 0} /><Stat label="Explained by a journal" value={b.counts.EXPLAINED ?? 0} /><Stat label="Paid and sent back" value={b.counts.RETURNED ?? 0} /><Stat label="Still open" value={b.counts.OPEN ?? 0} tone={b.counts.OPEN ? 'warn' : ''} /><Stat label="In our books, not at the bank" value={b.missingCount} tone={b.missingCount ? 'warn' : ''} /></div>}
        {maker && <><h2>Upload a statement</h2><div className="row"><select aria-label="Account" value={account} onChange={(e) => setAccount(e.target.value)}>{Object.keys(AT).map((x) => <option key={x} value={x}>{AT[x]}</option>)}</select>
          <input type="file" accept=".csv,text/csv" aria-label="Statement file" data-testid="bank-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then((csv) => setFile({ name: f.name, csv })); }} />
          <button disabled={busy} data-testid="bank-sample" onClick={() => void run(async () => { const s = await get<{ fileName: string; csv: string }>(`${F}/bank/sample`); setFile({ name: s.fileName, csv: s.csv }); }, 'An invented statement is ready to upload.')}>Make a sample (demo)</button></div>
          <p className="muted">A CSV file with the columns date, reference, description and amount.</p>
          {file && <div className="row"><span>{file.name}, {file.csv.trim().split('\n').length - 1} lines</span><button className="primary" disabled={busy} data-testid="bank-upload" onClick={() => void act(async () => { await post(`${F}/bank/statements`, { account, fileName: file.name, csv: file.csv }); setFile(null); }, 'Statement uploaded and compared with our books.')}>Upload and compare</button></div>}</>}
      </section>
      <section className="card"><div className="row between"><h2 style={{ margin: 0 }}>Lines nobody has explained</h2>{finance && !!b?.open.length && <button disabled={busy} data-testid="bank-read" onClick={() => void act(async () => setRead(await post<Read>(`${F}/bank/read-unclear`)), 'The AI worker has read the unclear lines.')}>Ask the AI worker to read them</button>}</div>
        {b?.open.length === 0 && <p className="muted">Nothing is open.</p>}
        {b?.open.map((l) => { const p = props.find((x) => x.subjectId === l.id), said = read?.lines.find((x) => x.lineId === l.id); return (
          <div key={l.id} data-testid="bank-line" style={{ borderTop: '1px solid var(--line)', padding: '.8rem 0' }}>
            <div className="row between"><div><strong>{formatTaka(l.amountPaisa)}</strong> <span className="muted">{day(l.bookedAt)}, {AT[l.account] ?? l.account}</span><br />{l.description || '(no text)'}{l.reference && <span className="muted"> · ref. {l.reference}</span>}</div><Status v={l.breakCode ?? 'NOT_IN_BOOKS'} tone="warn" /></div>
            {p ? <div className="said" data-testid="bank-proposal">The AI worker proposes entry {p.input.entries.join(', ')}, because the bank text says “{p.input.evidence.join('”, “')}”. The amount agrees exactly.
              {can(...p.approverRoles) && <div className="row" style={{ marginTop: '.5rem' }}><button className="primary" disabled={busy} data-testid="bank-approve" onClick={() => void act(() => post(`${T}/${p.id}/approve`, { note: 'Read the bank text and checked the entry' }), 'Matched.')}>Yes, match them</button><button disabled={busy} data-testid="bank-refuse" onClick={() => void act(() => post(`${T}/${p.id}/reject`, { note: 'Not the same payment' }), 'Proposal refused.')}>No</button></div>}</div>
              : said && said.verdict !== 'MATCH' && <p className="muted" data-testid="bank-said">{AI[said.verdict] ?? said.verdict}</p>}
            {finance && open?.line.id !== l.id && <div className="row" style={{ marginTop: '.4rem' }}><button className="small" disabled={busy} data-testid="bank-match" onClick={() => pick(l, 'MATCH')}>Match by hand</button>{maker && <button className="small" disabled={busy} data-testid="bank-journal" onClick={() => pick(l, 'JOURNAL')}>Write a journal</button>}</div>}
            {open?.line.id === l.id && open.how === 'MATCH' && <div data-testid="match-form"><p>Choose the entries that make up {formatTaka(l.amountPaisa)}. Chosen so far: <strong className={sum === l.amountPaisa ? '' : 'err'}>{formatTaka(sum)}</strong></p>
              {free.length === 0 && <p className="muted">No free entry fits this line.</p>}<div style={{ maxHeight: '16rem', overflow: 'auto' }}>{free.map((c) => <label className="check" key={c.id} style={{ marginTop: 0 }}><input type="checkbox" checked={picked.includes(c.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, c.id] : picked.filter((x) => x !== c.id))} />{c.seq}. {day(c.at)} {formatTaka(c.amountPaisa)} <span className="muted">{c.description} {c.policyNumber}</span></label>)}</div>
              <Sign label="Match" busy={busy || sum !== l.amountPaisa} testid="match" hint="Why do they belong together?" onSign={(reason) => act(async () => { await post(`${F}/bank/lines/${l.id}/match`, { entryIds: picked, reason }); setOpen(null); }, 'Matched.')}><button onClick={() => setOpen(null)}>Cancel</button></Sign></div>}
            {open?.line.id === l.id && open.how === 'JOURNAL' && <JournalForm accounts={j?.accounts ?? []} line={l} busy={busy} onCancel={() => setOpen(null)} onSend={(x) => act(async () => { await post(`${F}/journals`, x); setOpen(null); }, 'Sent to a second person.')} />}
          </div>); })}</section>
      {b && b.missingCount > 0 && <section className="card"><h2>In our books, not at the bank</h2><p className="muted">Older than three days, {formatTaka(b.missingPaisa)} in total. Ask the bank or the wallet provider.</p><div className="scroll"><table><thead><tr><th>Date</th><th>What</th><th>Reference</th><th className="num">Amount</th></tr></thead><tbody>{b.missingAtBank.slice(0, 50).map((c) => <tr key={c.id} data-testid="missing-row"><td className="nw">{day(c.at)}</td><td>{c.description}</td><td>{c.reference ?? '—'}</td><td className="num">{formatTaka(c.amountPaisa)}</td></tr>)}</tbody></table></div></section>}
      <section className="card"><h2>Journals</h2><p className="muted">For salaries, rent, bank charges and other office costs. Premium and claims can never be changed here.</p>
        {maker && <details data-testid="journal-new"><summary>Write a journal</summary><JournalForm accounts={j?.accounts ?? []} busy={busy} onSend={(x) => act(() => post(`${F}/journals`, x), 'Sent to a second person.')} /></details>}
        {j?.journals.length === 0 && <p className="muted">No journals yet.</p>}
        {j?.journals.map((x) => <div key={x.id} data-testid="journal" style={{ borderTop: '1px solid var(--line)', padding: '.7rem 0' }}><div className="row between"><span>{day(x.forDate)}: {x.reason} <span className="muted">by {x.maker}{x.checker && `, decided by ${x.checker}`}</span></span><Status v={x.status} tone={x.status === 'POSTED' ? 'ok' : x.status === 'PROPOSED' ? 'warn' : ''} /></div><ul>{x.lines.map((l, i) => <li key={i}>{l.debitPaisa ? 'Debit' : 'Credit'} {nameOf(l.account)}: {formatTaka(l.debitPaisa || l.creditPaisa)}</li>)}</ul>
          {x.status === 'PROPOSED' && (can('FINANCE_CHECKER') && x.makerUserId !== session.user.id ? <Sign label="Approve and post" second="Refuse" busy={busy} testid="journal-decide" onSign={(note) => act(() => post(`${F}/journals/${x.id}/decide`, { accept: true, note }), 'Posted to the ledger.')} onSecond={(note) => act(() => post(`${F}/journals/${x.id}/decide`, { accept: false, note }), 'Refused.')} /> : <p className="muted">Waits for a second person from finance.</p>)}</div>)}</section>
      <section className="card"><h2>Uploaded statements</h2>{b?.statements.length === 0 && <p className="muted">None yet.</p>}<ul>{b?.statements.map((s) => <li key={s.id}>{AT[s.account] ?? s.account}: {s.fileName}, {day(s.fromDate)} to {day(s.toDate)}, {s.lineCount} lines</li>)}</ul></section>
    </>
  );
}

/** One debit and one credit. For a bank line the cash side is fixed, so the journal explains the line exactly. */
function JournalForm({ accounts, line, busy, onSend, onCancel }: { accounts: { code: string; name: string }[]; line?: Line; busy: boolean; onSend: (x: object) => Promise<unknown>; onCancel?: () => void }) {
  const out = line ? line.amountPaisa < 0 : true, others = accounts.filter((a) => a.code !== CASH);
  const [other, setOther] = useState(line && out ? '5300' : '2900'); const [dr, setDr] = useState('5310'); const [cr, setCr] = useState(CASH); const [taka, setTaka] = useState(''); const [date, setDate] = useState(''); const [reason, setReason] = useState('');
  const paisa = line ? Math.abs(line.amountPaisa) : Math.round(Number(taka) * 100), [d, c] = line ? (out ? [other, CASH] : [CASH, other]) : [dr, cr];
  const pick = (label: string, v: string, set: (x: string) => void, list: typeof accounts) => <div><label>{label}<select aria-label={label} style={{ width: '100%' }} value={v} onChange={(e) => set(e.target.value)}>{list.map((a) => <option key={a.code} value={a.code}>{a.code} {a.name}</option>)}</select></label></div>;
  return (
    <div data-testid="journal-form"><div className="grid">{line ? pick(out ? 'What was it for?' : 'What is it?', other, setOther, others) : <>{pick('Debit', dr, setDr, accounts)}{pick('Credit', cr, setCr, accounts)}<div><label>Taka<input type="number" min={0} aria-label="Taka" value={taka} onChange={(e) => setTaka(e.target.value)} /></label></div><div><label>Date<input type="date" aria-label="Date" value={date} onChange={(e) => setDate(e.target.value)} /></label></div></>}<div><label>Reason<input aria-label="Reason" data-testid="journal-reason" value={reason} onChange={(e) => setReason(e.target.value)} /></label></div></div>
      <div className="row" style={{ marginTop: '.6rem' }}><button className="primary" data-testid="journal-send" disabled={busy || reason.trim().length < 5 || !(paisa > 0) || d === c || (!line && !date)} onClick={() => void onSend({ forDate: line ? line.bookedAt : `${date}T12:00:00+06:00`, reason, lines: [{ account: d, debitPaisa: paisa, creditPaisa: 0 }, { account: c, debitPaisa: 0, creditPaisa: paisa }], ...(line ? { bankLineId: line.id } : {}) })}>Send to a second person</button>{onCancel && <button onClick={onCancel}>Cancel</button>}</div></div>
  );
}
