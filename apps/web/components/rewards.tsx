'use client';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { useDesk } from '@/lib/desk';
import { Messages, Sign } from './finance';
import { Status } from './ui';

const ACTION: Record<string, [string, string]> = { GOODS_RAISED: ['I raised my goods before a flood', 'বন্যার আগে জিনিস উঁচুতে তুলেছি'], HEALTH_CHECK: ['I had a health check', 'স্বাস্থ্য পরীক্ষা করিয়েছি'], CLAIM_FREE: ['A year of driving without a claim', 'এক বছর কোনো দাবি ছাড়া গাড়ি চালিয়েছি'] };
interface Mine { on: boolean; perRewardPaisa: number; claims: { action: string; year: number; status: string; amountPaisa: number | null }[] }
interface Desk_ { rules: { on: boolean } | null; claims: { id: string; name: string; action: string; proof: string; status: string; amountPaisa: number | null; note: string | null }[] }

/** For a customer. Shows nothing at all while rewards are switched off. */
export function MyRewards() {
  const d = useDesk(), { token, get, post, run, t, bn, busy } = d; const [v, setV] = useState<Mine | null>(null); const [f, setF] = useState({ action: 'GOODS_RAISED', proof: '' });
  const load = useCallback(async () => setV(await get<Mine>('/v1/me/rewards')), [get]);
  useEffect(() => { if (token) void run(load); }, [token, load, run]);
  if (!v?.on) return null;
  return (
    <section className="card" data-testid="my-rewards"><h2>{t('Rewards', 'পুরস্কার')}</h2><p className="muted">{t(`${formatTaka(v.perRewardPaisa)} for one step that lowers a risk, once a year each. It never changes your price or your claims.`, `ঝুঁকি কমায় এমন একটি কাজে ${formatTaka(v.perRewardPaisa, 'bn')}, বছরে একবার। এতে আপনার প্রিমিয়াম বা দাবি বদলায় না।`)}</p><Messages d={d} />
      {v.claims.map((c) => <p key={c.action + c.year}>{ACTION[c.action][bn ? 1 : 0]} ({c.year}) <Status v={c.status} /> {c.amountPaisa ? formatTaka(c.amountPaisa, bn ? 'bn' : 'en') : ''}</p>)}
      <label htmlFor="ra">{t('What did you do?', 'কী করেছেন?')}</label><select id="ra" value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })}>{Object.entries(ACTION).map(([k, l]) => <option key={k} value={k}>{l[bn ? 1 : 0]}</option>)}</select>
      <label htmlFor="rp">{t('How can we check it?', 'আমরা কীভাবে যাচাই করব?')}</label><input id="rp" value={f.proof} onChange={(e) => setF({ ...f, proof: e.target.value })} />
      <button data-testid="ask-reward" disabled={busy || f.proof.trim().length < 10} onClick={() => void run(async () => { await post('/v1/me/rewards', f); setF({ ...f, proof: '' }); await load(); }, t('We received it. A person checks it.', 'পেয়েছি। একজন কর্মী যাচাই করবেন।'))}>{t('Send', 'পাঠান')}</button>
    </section>
  );
}

/** For staff: one person checks the proof, another releases. */
export function RewardDesk() {
  const d = useDesk(), { session, get, post, run, can, busy } = d; const [v, setV] = useState<Desk_ | null>(null);
  const load = useCallback(async () => setV(await get<Desk_>('/v1/tenant/rewards')), [get]);
  useEffect(() => { if (session && can('CLAIMS_MANAGER', 'FINANCE_CHECKER', 'EXECUTIVE', 'COMPLIANCE')) void run(load); }, [session, load, run, can]);
  if (!v) return null;
  const act = (fn: () => Promise<unknown>, done: string) => run(async () => { await fn(); await load(); }, done);
  return (
    <section className="card" data-testid="reward-desk"><h2>Rewards</h2><p className="muted">{v.rules?.on ? 'Switched on.' : 'Switched off: nobody can ask. Turning it on needs two people and counsel’s advice.'}</p><Messages d={d} />
      {v.claims.map((c) => <div key={c.id} className="card" style={{ marginBottom: '.8rem' }}><h3>{c.name}: {ACTION[c.action][0]} <Status v={c.status} /></h3><p className="said">{c.proof}</p>{c.note && <p>{c.note}</p>}
        {c.status === 'ASKED' && can('CLAIMS_MANAGER', 'EXECUTIVE') && <Sign label="Approve" second="Refuse" busy={busy} testid="reward-decide" hint="What did you check? (10 letters or more)" onSign={(note) => act(() => post(`/v1/tenant/rewards/${c.id}/decide`, { approve: true, note }), 'Approved. Finance releases it.')} onSecond={(note) => act(() => post(`/v1/tenant/rewards/${c.id}/decide`, { approve: false, note }), 'Recorded.')} />}
        {c.status === 'APPROVED' && can('FINANCE_CHECKER') && <button className="primary" disabled={busy} onClick={() => void act(() => post(`/v1/tenant/rewards/${c.id}/release`), 'Released to the wallet.')}>Release {formatTaka(c.amountPaisa ?? 0)}</button>}</div>)}
    </section>
  );
}
