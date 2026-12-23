'use client';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { day, useDesk } from '@/lib/desk';
import { Status } from '@/components/ui';

interface Change { id: string; status: string; before: Record<string, unknown>; after: Record<string, unknown>; deltaPaisa: number; annualPaisa: number; validUntil: string; obligationId: string | null; uwReason: string | null }
export interface Statement { status: string; paymentFrequency: string; instalments: { id: string; seq: number; dueAt: string; amountPaisa: number; status: string }[]; next: { id: string; seq: number; dueAt: string; amountPaisa: number; overdue: boolean; graceEndsAt: string | null } | null; refunds: { amountPaisa: number; status: string }[]; change: Change | null }
export interface Preview { direction: 'CHARGE' | 'CREDIT' | 'NONE'; amountPaisa: number; previousPaisa: number; annualPaisa: number; daysLeft: number; decision: string; reason: { en: string; bn?: string } | null; raisedLimits: { code: string; name: { en: string; bn?: string }; waitingDays: number }[] }
export interface Field { key: string; label: { en: string; bn?: string }; type: string; options?: { value: string; label: { en: string; bn?: string } }[] }
type D = ReturnType<typeof useDesk>;

/** What a change costs, in words, before anybody agrees to it. */
export function PriceOf({ p, d }: { p: Preview; d: D }) {
  const { t, bn, locale } = d, tk = (n: number) => formatTaka(n, locale);
  return <div data-testid="change-price">
    <p>{t('Yearly price', 'বছরের দাম')}: {tk(p.previousPaisa)} → <strong>{tk(p.annualPaisa)}</strong></p>
    <p>{p.direction === 'CHARGE' ? t(`To pay now for the ${p.daysLeft} days left: ${tk(p.amountPaisa)}. The change starts when you pay.`, `বাকি ${p.daysLeft} দিনের জন্য এখন দিতে হবে: ${tk(p.amountPaisa)}। টাকা দিলে পরিবর্তন শুরু হবে।`) : p.direction === 'CREDIT' ? t(`You get back ${tk(p.amountPaisa)}: first off your later instalments, the rest as a refund.`, `আপনি ফেরত পাবেন ${tk(p.amountPaisa)}: আগে পরের কিস্তি কমবে, বাকিটা ফেরত।`) : t('No change in price.', 'দামে পরিবর্তন নেই।')}</p>
    {p.raisedLimits.map((r) => <p key={r.code} className="muted">{t(`The higher limit for ${r.name.en} starts ${r.waitingDays} days after the change. Until then the old limit applies.`, `${r.name.bn ?? r.name.en} এর বাড়তি সীমা পরিবর্তনের ${r.waitingDays} দিন পর থেকে। তার আগে পুরোনো সীমা।`)}</p>)}
    {p.decision !== 'ACCEPT' && <p className="muted">⚠ {(bn && p.reason?.bn) || p.reason?.en} {p.decision === 'REFER' && t('A person will look at this first.', 'আগে একজন কর্মী দেখবেন।')}</p>}
  </div>;
}

/** Instalments, refunds and changes of one policy. */
export function Billing({ policyId, input, fields, onChange }: { policyId: string; input: Record<string, unknown>; fields: Field[]; onChange: () => void }) {
  const d = useDesk(), { get, post, run, router, t, bn, err, msg, busy, locale } = d; const [s, setS] = useState<Statement | null>(null);
  const [want, setWant] = useState<Record<string, unknown>>({}); const [p, setP] = useState<Preview | null>(null);
  const load = useCallback(async () => setS(await get<Statement>(`/v1/me/policies/${policyId}/billing`)), [get, policyId]);
  useEffect(() => { void run(load); }, [load, run]);
  const pay = (id: string) => run(async () => router.push((await post<{ redirectUrl: string }>(`/v1/me/obligations/${id}/pay`, { provider: 'BKASH' })).redirectUrl));
  const changed = Object.fromEntries(Object.entries(want).filter(([k, v]) => v !== input[k])), tk = (n: number) => formatTaka(n, locale);
  const set = (k: string, v: unknown) => { setP(null); setWant({ ...want, [k]: v }); };
  if (!s) return err ? <p className="err">{err}</p> : null;
  return (
    <div data-testid="billing">
      {s.next && <p className={s.next.overdue ? 'err' : ''} data-testid="next-payment">{s.next.overdue ? t(`Instalment ${s.next.seq} of ${tk(s.next.amountPaisa)} was due on ${day(s.next.dueAt)}. Your cover ends on ${day(s.next.graceEndsAt)} if it is not paid.`, `কিস্তি ${s.next.seq}, ${tk(s.next.amountPaisa)}, ${day(s.next.dueAt)} তারিখে দেওয়ার কথা ছিল। না দিলে ${day(s.next.graceEndsAt)} তারিখে কভার শেষ হবে।`) : t(`Next payment: ${tk(s.next.amountPaisa)} on ${day(s.next.dueAt)}.`, `পরের কিস্তি: ${tk(s.next.amountPaisa)}, ${day(s.next.dueAt)}।`)} <button className={s.next.overdue ? 'primary' : ''} disabled={busy} data-testid="pay-instalment" onClick={() => void pay(s.next!.id)}>{t('Pay now', 'এখন দিন')}</button></p>}
      {s.change && <div role="status" data-testid="pending-change"><p>{s.change.status === 'REFERRED' ? t('Your change is with our underwriter.', 'আপনার পরিবর্তন আমাদের আন্ডাররাইটার দেখছেন।') : t(`Your change is ready. Pay ${tk(s.change.deltaPaisa)} by ${day(s.change.validUntil)} to start it.`, `আপনার পরিবর্তন তৈরি। শুরু করতে ${day(s.change.validUntil)} এর মধ্যে ${tk(s.change.deltaPaisa)} দিন।`)}</p>
        {s.change.obligationId && <button className="primary" disabled={busy} data-testid="pay-change" onClick={() => void pay(s.change!.obligationId!)}>{t('Pay and start the change', 'টাকা দিয়ে শুরু করুন')}</button>}</div>}
      {s.refunds.map((r, i) => <p key={i} className="muted" data-testid="refund">{t('Refund', 'ফেরত')} {tk(r.amountPaisa)}: {r.status === 'PAID' ? t('paid', 'দেওয়া হয়েছে') : t('being processed', 'প্রক্রিয়াধীন')}</p>)}
      {s.instalments.length > 1 && <details><summary>{t('All instalments', 'সব কিস্তি')}</summary><table><tbody>{s.instalments.map((i) => <tr key={i.id} data-testid="instalment"><td>{i.seq}</td><td>{day(i.dueAt)}</td><td className="num">{tk(i.amountPaisa)}</td><td><Status v={i.status} /></td></tr>)}</tbody></table></details>}
      {fields.length > 0 && s.status === 'IN_FORCE' && <details data-testid="change-cover"><summary>{t('Change my cover', 'আমার কভার বদলান')}</summary>
        <div className="grid">{fields.map((f) => { const id = `${f.key}-${policyId}`, v = want[f.key] ?? input[f.key]; return <div key={f.key}>{f.type !== 'boolean' && <label htmlFor={id}>{(bn && f.label.bn) || f.label.en}</label>}
          {f.type === 'enum' ? <select id={id} data-testid={`want-${f.key}`} value={String(v ?? '')} onChange={(e) => set(f.key, e.target.value)}>{f.options?.map((o) => <option key={o.value} value={o.value}>{(bn && o.label.bn) || o.label.en}</option>)}</select>
            : f.type === 'boolean' ? <label className="check" htmlFor={id}><input id={id} type="checkbox" checked={!!v} onChange={(e) => set(f.key, e.target.checked)} />{(bn && f.label.bn) || f.label.en}</label> : <input id={id} type="number" min={0} max={10} value={Number(v ?? 0)} onChange={(e) => set(f.key, Number(e.target.value))} />}</div>; })}</div>
        <div className="row" style={{ marginTop: '.5rem' }}><button disabled={busy || !Object.keys(changed).length} data-testid="preview-change" onClick={() => void run(async () => setP(await post<Preview>(`/v1/me/policies/${policyId}/changes/preview`, changed)))}>{t('Show the price', 'দাম দেখুন')}</button>
          {p && p.decision !== 'DECLINE' && <button className="primary" disabled={busy} data-testid="confirm-change" onClick={() => void run(async () => { await post(`/v1/me/policies/${policyId}/changes`, changed); setP(null); setWant({}); await load(); onChange(); }, t('Your change is saved.', 'আপনার পরিবর্তন সংরক্ষিত।'))}>{t('I agree', 'আমি রাজি')}</button>}</div>
        {p && <PriceOf p={p} d={d} />}</details>}
      {msg && <p role="status">{msg}</p>}{err && <p className="err" role="alert">{err}</p>}
    </div>
  );
}
