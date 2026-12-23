'use client';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { day, useDesk } from '@/lib/desk';
import { level } from './climate';
import { Messages, Sign } from './finance';
import { Status } from './ui';

interface L { en: string; bn?: string }
interface Ev { id: string; no: number; danger: string; areaName: L; status: string; openedAt: string; needs: string; stages: { code: string; name: L; sharePct: number; reached: { at: string; value: number } | null }[]; atStake: { families: number; paisa: number }; paid: { families: number; payments: number; arrived: number; approvedPaisa: number; arrivedPaisa: number; automatic: boolean }; confirmedBy: string | null; signedBy: string | null; mayConfirm: boolean; maySign: boolean }
interface View { plan: { capPaisa: number; until: string; live: boolean } | null; events: Ev[] }
interface Help { perYearPaisa: number; perFamilyPaisa: number; usedPaisa: number; requests: { id: string; name: string; area: string; story: string; status: string; amountPaisa: number | null; note: string | null; mayRelease: boolean }[] }
const when = (s: string) => new Date(s).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const EVENT: Record<string, string> = { PROPOSED: 'Waits for two people', CONFIRMED: 'Waits for the second person', SIGNED: 'Signed' };

/** Lines that were crossed, the two signatures and where the money is. */
export function Events({ onChange }: { onChange?: () => void }) {
  const d = useDesk(), { session, get, post, run, can, busy } = d; const [v, setV] = useState<View | null>(null);
  const load = useCallback(async () => setV(await get<View>('/v1/tenant/climate/events')), [get]);
  useEffect(() => { if (session) void run(load); }, [session, load, run]);
  const act = (fn: () => Promise<unknown>, done: string) => run(async () => { await fn(); await load(); onChange?.(); }, done);
  if (!session || !v) return null;
  return (
    <section className="card" data-testid="events"><h2>Events</h2><Messages d={d} />
      {v.events.length === 0 && <p className="muted">No line has been crossed.</p>}
      {v.events.map((e) => <div key={e.id} className="card" data-testid="event" style={{ marginBottom: '.8rem' }}>
        <h3>Event {e.no}: {e.danger === 'FLOOD' ? 'flood' : 'earthquake'} in {e.areaName.en} <span className="chip" data-testid="event-status">{EVENT[e.status]}</span></h3>
        <ul>{e.stages.map((s) => <li key={s.code}>{s.sharePct}%: {s.name.en}. {s.reached ? <strong>Reached {when(s.reached.at)}, {level(e.danger, s.reached.value)}</strong> : <span className="muted">Not reached</span>}</li>)}</ul>
        <p>{e.atStake.families.toLocaleString('en-GB')} families, {formatTaka(e.atStake.paisa)} in all.</p>
        {e.paid.payments > 0 && <p data-testid="event-paid">{e.paid.automatic ? 'First part paid under the signed plan. ' : ''}Approved for {e.paid.families.toLocaleString('en-GB')} families: {formatTaka(e.paid.approvedPaisa)}. Arrived: {formatTaka(e.paid.arrivedPaisa)} ({e.paid.arrived} of {e.paid.payments} payments){e.paid.arrived < e.paid.payments ? <>; <a href="/portal/payouts">see what is stuck</a></> : ''}.</p>}
        <p className="muted">{e.confirmedBy ? `Confirmed by ${e.confirmedBy}. ` : ''}{e.signedBy ? `Released by ${e.signedBy}.` : `Releasing this needs ${e.needs.toLowerCase().replaceAll('_', ' ')}.`}</p>
        {e.mayConfirm && can('CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'EXECUTIVE') && <button className="primary" data-testid="event-confirm" disabled={busy} onClick={() => void act(() => post(`/v1/tenant/climate/events/${e.id}/confirm`), 'Confirmed. A second person releases the money.')}>I checked the readings: confirm</button>}
        {e.maySign && <button className="primary" data-testid="event-sign" disabled={busy} onClick={() => void act(() => post(`/v1/tenant/climate/events/${e.id}/sign`), 'Released. The money is on its way.')}>Release {formatTaka(e.atStake.paisa)} to {e.atStake.families.toLocaleString('en-GB')} families</button>}
      </div>)}
      <h3>Earthquake payout plan</h3>
      {v.plan ? <p data-testid="plan">Up to {formatTaka(v.plan.capPaisa)} in 72 hours may be paid before anyone looks, until {v.plan.until}. <strong>{v.plan.live ? 'Switched on.' : 'Switched off.'}</strong></p> : <p data-testid="plan">No plan is signed: every payment waits for two people.</p>}
      {v.plan?.live && can('CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'EXECUTIVE', 'FINANCE_CHECKER') && <Sign label="Stop automatic payment" hint="Why stop?" busy={busy} testid="stop" onSign={(reason) => act(() => post('/v1/tenant/climate/stop', { reason: reason.length < 10 ? `Stopped: ${reason}` : reason }), 'Stopped. It stays off until two people sign a new plan.')} />}
    </section>
  );
}

/** Families who were hit and got nothing. One person decides, another releases. */
export function HelpDesk() {
  const d = useDesk(), { session, get, post, run, can, busy } = d; const [v, setV] = useState<Help | null>(null); const [amount, setAmount] = useState<Record<string, string>>({});
  const load = useCallback(async () => setV(await get<Help>('/v1/tenant/climate/help')), [get]);
  useEffect(() => { if (session) void run(load); }, [session, load, run]);
  const act = (fn: () => Promise<unknown>, done: string) => run(async () => { await fn(); await load(); }, done);
  if (!session || !v) return null;
  return (
    <section className="card" data-testid="help-fund"><h2>Help fund</h2><p className="muted">For covered families who were hit and got nothing. This year: {formatTaka(v.usedPaisa)} of {formatTaka(v.perYearPaisa)} given. At most {formatTaka(v.perFamilyPaisa)} for one family.</p><Messages d={d} />
      {v.requests.length === 0 && <p className="muted">Nobody has asked.</p>}
      {v.requests.map((r) => <div key={r.id} className="card" data-testid="help-request" style={{ marginBottom: '.8rem' }}>
        <h3>{r.name}, {r.area.replaceAll('_', ' ').toLowerCase()} <Status v={r.status} /></h3><p className="said">{r.story}</p>
        {r.amountPaisa !== null && <p>{formatTaka(r.amountPaisa)}. {r.note}</p>}{r.status === 'NOT_GIVEN' && <p>{r.note}</p>}
        {r.status === 'ASKED' && can('CLAIMS_MANAGER', 'EXECUTIVE') && <><label htmlFor={`h-${r.id}`}>Amount, Tk</label><input id={`h-${r.id}`} data-testid="help-amount" type="number" min={1} value={amount[r.id] ?? ''} onChange={(e) => setAmount({ ...amount, [r.id]: e.target.value })} />
          <Sign label="Give" second="Do not give" busy={busy} testid="help-decide" hint="What did you check? (10 letters or more)" onSign={(note) => act(() => post(`/v1/tenant/climate/help/${r.id}/decide`, { give: true, amountPaisa: Math.round(Number(amount[r.id]) * 100), note }), 'Decided. Finance releases it.')} onSecond={(note) => act(() => post(`/v1/tenant/climate/help/${r.id}/decide`, { give: false, note }), 'Recorded.')} /></>}
        {r.mayRelease && can('FINANCE_CHECKER') && <button className="primary" data-testid="help-release" disabled={busy} onClick={() => void act(() => post(`/v1/tenant/climate/help/${r.id}/release`), 'Released to the wallet.')}>Release {formatTaka(r.amountPaisa ?? 0)}</button>}
      </div>)}
    </section>
  );
}
