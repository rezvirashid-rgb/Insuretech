'use client';
import { useCallback, useEffect, useState } from 'react';
import { useDesk } from '@/lib/desk';
import { Messages, Sign } from '@/components/finance';
import { Status } from '@/components/ui';

interface Call { id: string; fromNumber: string; status: string; callBackReason: string | null; createdAt: string; turns: { who: string; text: string; heard?: string }[] }

export default function PhoneCalls() {
  const d = useDesk(), { session, get, post, run, can, busy } = d; const [calls, setCalls] = useState<Call[] | null>(null);
  const load = useCallback(async () => setCalls(await get<Call[]>('/v1/tenant/phone')), [get]);
  useEffect(() => { if (session) void run(load); }, [session, load, run]);
  if (!session) return null;
  const waiting = calls?.filter((c) => c.status === 'CALL_BACK') ?? [], rest = calls?.filter((c) => c.status !== 'CALL_BACK') ?? [];
  const card = (c: Call) => <section className="card" key={c.id} data-testid="phone-call"><h2>{c.fromNumber} <Status v={c.status} /></h2><p className="muted">{new Date(c.createdAt).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka' })}{c.callBackReason ? ` · ${c.callBackReason}` : ''}</p>
    <details><summary>What was said</summary>{c.turns.map((x, i) => <p key={i} className={x.who === 'US' ? 'said' : ''} style={{ whiteSpace: 'pre-wrap' }}><strong>{x.who === 'US' ? 'Phone line' : 'Caller'}:</strong> {x.text}{x.heard ? <span className="muted"> (heard: {x.heard})</span> : null}</p>)}</details>
    {c.status === 'CALL_BACK' && can('CLAIMS_OFFICER', 'CLAIMS_MANAGER') && <Sign label="Called back" hint="What did you agree?" busy={busy} testid="called-back" onSign={(note) => run(async () => { await post(`/v1/tenant/phone/${c.id}/called-back`, { note }); await load(); }, 'Recorded.')} />}</section>;
  return (
    <>
      <section className="card"><h1>Phone line</h1><p className="muted">Calls the AI helper could not finish wait here for a person. <a href="/phone-demo">Try the line yourself</a>.</p><Messages d={d} />{calls && !waiting.length && <p className="muted">Nobody is waiting.</p>}</section>
      {waiting.map(card)}{rest.map(card)}
    </>
  );
}
