'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useDesk } from '@/lib/desk';
import { say, type Note } from '@/lib/finance';
import { Messages } from './finance';
import { Status } from './ui';

interface Night { id: string; day: string; status: string; attempt: number; steps: { step: string; ok: boolean; error?: string }[]; exceptions: (Note & { link: string; text?: string })[] }
const STEP: Record<string, string> = { MEASUREMENTS: 'River levels and shaking', BILLING: 'Reminders, late payments and lapses', BANK: 'Bank compared with our books', REINSURANCE: 'Reinsurers’ parts booked', CHECKS: 'Books checked against the daily work', COMPLIANCE: 'Licences, deadlines and filings checked', CHALLENGE: 'A second AI checked a sample of the AI workers', SEAL: 'Books sealed' };

/** What last night’s run needs a person for. The routine itself stays out of the way. */
export function NightPanel({ full = false }: { full?: boolean }) {
  const d = useDesk(), { session, get, post, run, can, busy } = d; const [rows, setRows] = useState<Night[] | null>(null); const sees = can('FINANCE_MAKER', 'FINANCE_CHECKER', 'EXECUTIVE', 'COMPLIANCE', 'INSURER_ADMIN');
  const load = useCallback(async () => { if (sees) setRows(await get<Night[]>('/v1/tenant/night')); }, [get, sees]);
  useEffect(() => { if (session) void run(load); }, [session, load, run]);
  if (!session || !sees) return full && session ? <p className="muted">Finance, compliance and the management see this page.</p> : null;
  const last = rows?.[0];
  return (
    <section className="card" data-testid="night"><div className="row between"><h2 style={{ margin: 0 }}>Last night {last && <Status v={last.status} tone={last.status === 'DONE' ? 'ok' : 'bad'} />}</h2>{can('FINANCE_MAKER', 'FINANCE_CHECKER', 'EXECUTIVE', 'INSURER_ADMIN') && <button className="small" disabled={busy} data-testid="night-run" onClick={() => void run(async () => { await post('/v1/tenant/night/run'); await load(); }, 'The night run is finished.')}>Run it now</button>}</div><Messages d={d} />
      {rows && !last && <p className="muted">It has not run yet. It runs by itself after midnight.</p>}
      {last && <><p>{last.exceptions.length === 0 ? `All work of ${last.day} is done and nothing needs you.` : `The work of ${last.day} is done. These need a person:`}</p><ul data-testid="night-exceptions">{last.exceptions.map((e, i) => <li key={i} data-code={e.code}>{e.link === '/portal/night' ? say(e) : <Link href={e.link}>{say(e)}</Link>}</li>)}</ul></>}
      {full && last && <><h3>What was done</h3><table><tbody>{last.steps.map((s) => <tr key={s.step} data-testid="night-step"><td>{STEP[s.step] ?? s.step}</td><td><Status v={s.ok ? 'DONE' : 'FAILED'} /></td><td className="muted">{s.error}</td></tr>)}</tbody></table>
        {rows!.length > 1 && <><h3>Earlier nights</h3><ul>{rows!.slice(1).map((n) => <li key={n.id}>{n.day} <Status v={n.status} /> {n.exceptions.length} for a person</li>)}</ul></>}</>}
      {!full && last && <p><Link href="/portal/night">See everything that was done</Link></p>}</section>
  );
}
