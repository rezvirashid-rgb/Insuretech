'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { day, problem, useDesk } from '@/lib/desk';
import { LINES, STATEMENT, type Figures, type Result } from '@/lib/finance';

type Desk = ReturnType<typeof useDesk>;
export function Messages({ d }: { d: Pick<Desk, 'err' | 'msg'> }) { return <>{d.err && <p className="err" role="alert">{d.err}</p>}{d.msg && <p role="status">{d.msg}</p>}</>; }

/** A signature: a person writes why, then presses. Nothing is signed without words. */
export function Sign({ label, second, onSign, onSecond, busy, testid, hint = 'What did you check?', children }: { label: string; second?: string; onSign: (note: string) => Promise<unknown>; onSecond?: (note: string) => Promise<unknown>; busy: boolean; testid: string; hint?: string; children?: ReactNode }) {
  const [note, setNote] = useState(''); const off = busy || note.trim().length < 3, go = (f: (n: string) => Promise<unknown>) => async () => { if (await f(note.trim())) setNote(''); };
  return <div className="row" style={{ marginTop: '.6rem' }}><input aria-label={hint} placeholder={hint} value={note} data-testid={`${testid}-note`} onChange={(e) => setNote(e.target.value)} /><button className="primary" disabled={off} data-testid={testid} onClick={() => void go(onSign)()}>{label}</button>{second && onSecond && <button disabled={off} data-testid={`${testid}-no`} onClick={() => void go(onSecond)()}>{second}</button>}{children}</div>;
}

/** Words drafted by an AI or written by a person. The person may always change them. */
export function DraftedWords({ label, text, byAi, canEdit, busy, draft, save, testid }: { label: string; text: string | null; byAi: boolean; canEdit: boolean; busy: boolean; draft?: () => Promise<unknown>; save: (t: string) => Promise<unknown>; testid: string }) {
  const [v, setV] = useState<string | null>(null);
  return (
    <div data-testid={testid}><h3>{label}</h3>
      {text ? <p className="said" data-testid={`${testid}-text`}>{text}</p> : <p className="muted">Nothing written yet.</p>}
      {text && byAi && <p className="muted">Drafted by an AI worker. Every figure in it was filled in by our own code.</p>}
      {canEdit && v === null && <div className="row">{draft && <button disabled={busy} data-testid={`${testid}-draft`} onClick={() => void draft()}>{text ? 'Ask the AI for a new draft' : 'Ask the AI for a draft'}</button>}<button disabled={busy} data-testid={`${testid}-edit`} onClick={() => setV(text ?? '')}>{text ? 'Change the words' : 'Write it myself'}</button></div>}
      {v !== null && <><textarea aria-label={label} rows={5} style={{ width: '100%' }} value={v} onChange={(e) => setV(e.target.value)} /><div className="row" style={{ marginTop: '.5rem' }}><button className="primary" disabled={busy || v.trim().length < 3} data-testid={`${testid}-save`} onClick={() => void (async () => { if (await save(v)) setV(null); })()}>Save</button><button onClick={() => setV(null)}>Cancel</button></div></>}
    </div>
  );
}

export interface Ask { title: string; accounts: string; from?: string; to?: string; line?: string }
interface Entry { id: string; seq: number; kind: string; entryDate: string; description: string; lines: { account: string; debitPaisa: number; creditPaisa: number; businessLine: string }[] }
/** The entries behind one figure. The year-end transfer is not part of a result, so it is left out there. */
export function Entries({ ask, onClose, get }: { ask: Ask; onClose: () => void; get: Desk['get'] }) {
  const [rows, setRows] = useState<Entry[] | null>(null); const [err, setErr] = useState('');
  useEffect(() => { setRows(null); setErr(''); const q = new URLSearchParams({ account: ask.accounts, limit: '100', ...(ask.from ? { from: ask.from } : {}), ...(ask.to ? { to: ask.to } : {}), ...(ask.line ? { line: ask.line } : {}) }); get<Entry[]>(`/v1/tenant/ledger/entries?${q}`).then((r) => setRows(ask.from ? r.filter((e) => e.kind !== 'YEAR_END') : r)).catch((e) => setErr(problem(e))); }, [ask, get]);
  const set = new Set(ask.accounts.split(','));
  return (
    <section className="card" data-testid="entries"><div className="row between"><h2 style={{ margin: 0 }}>Behind “{ask.title}”</h2><button className="small" onClick={onClose}>Close</button></div>
      {err && <p className="err" role="alert">{err}</p>}{rows?.length === 0 && <p className="muted">No entries.</p>}
      {rows && rows.length > 0 && <div className="scroll"><table><thead><tr><th>No.</th><th>Date</th><th>What happened</th><th className="num">In</th><th className="num">Out</th></tr></thead><tbody>{rows.map((e) => { const mine = e.lines.filter((l) => set.has(l.account) && (!ask.line || l.businessLine === ask.line)), s = (k: 'debitPaisa' | 'creditPaisa') => mine.reduce((a, l) => a + l[k], 0); return <tr key={e.id} data-testid="entry-row"><td>{e.seq}</td><td className="nw">{day(e.entryDate)}</td><td>{e.description}</td><td className="num">{s('creditPaisa') ? formatTaka(s('creditPaisa')) : ''}</td><td className="num">{s('debitPaisa') ? formatTaka(s('debitPaisa')) : ''}</td></tr>; })}</tbody></table></div>}
      {rows?.length === 100 && <p className="muted">The newest 100 are shown.</p>}<p className="muted">“In” is the credit side of these accounts and “Out” the debit side.</p></section>
  );
}

/** The profit statement by line of business. With `open`, every figure opens its entries. */
export function Statement({ lines, total, open, shown }: { lines: Figures['lines']; total: Result; open?: (a: Pick<Ask, 'title' | 'accounts' | 'line'>) => void; shown?: Ask | null }) {
  const cell = (r: Result, s: (typeof STATEMENT)[number], line?: string) => { const v = formatTaka(r[s.key] as number); return open ? <button className="figure" aria-pressed={shown?.accounts === s.accounts && shown?.line === line} data-testid={`fig-${s.key}${line ? `-${line}` : ''}`} onClick={() => open({ title: line ? `${s.label}, ${LINES[line] ?? line}` : s.label, accounts: s.accounts, line })}>{v}</button> : <span data-testid={`fig-${s.key}${line ? `-${line}` : ''}`}>{v}</span>; };
  return <div className="scroll"><table><thead><tr><th>In Taka</th>{lines.map((l) => <th key={l.line} className="num">{LINES[l.line] ?? l.line}</th>)}<th className="num">Total</th></tr></thead><tbody>{STATEMENT.map((s) => <tr key={s.key} className={s.sum ? 'sum' : undefined}><td>{s.label}</td>{lines.map((l) => <td key={l.line} className="num">{cell(l, s, l.line)}</td>)}<td className="num">{cell(total, s)}</td></tr>)}</tbody></table></div>;
}
