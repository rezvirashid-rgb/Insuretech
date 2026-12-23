'use client';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { useDesk } from '@/lib/desk';

interface L { en: string; bn?: string }
interface Mine { areas: { code: string; name: L }[]; area: string | null; asks: { id: string; policyNumber: string; line: string }[]; covers: { coverId: string; areaName: L; paidPaisa: number; mayAsk: boolean; help: { status: string; amountPaisa: number | null } | null }[] }

/** For a customer after a flood: were you hit, where do you live, and help when cover paid nothing. */
export function FloodQuestions({ onChange }: { onChange: () => void }) {
  const d = useDesk(), { session, get, post, run, t, bn, busy, err, msg, token } = d; const [v, setV] = useState<Mine | null>(null); const [story, setStory] = useState('');
  const load = useCallback(async () => setV(await get<Mine>('/v1/me/climate')), [get]);
  useEffect(() => { if (session) void run(load); }, [session, load, run]);
  const act = (fn: () => Promise<unknown>, done: string) => run(async () => { await fn(); await load(); onChange(); }, done);
  if (!token || !v) return null;
  const s = (x: L) => (bn && x.bn) || x.en;
  return (
    <>
      {err && <p className="err" role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}
      {v.asks.map((a) => <section className="card" key={a.id} data-testid="flood-ask"><h2>{t('Did the flood hit you?', 'বন্যায় আপনার কোনো ক্ষতি হয়েছে?')}</h2>
        <p>{a.line === 'MOTOR' ? t(`A flood was measured in your area. Was your vehicle damaged? Your policy is ${a.policyNumber}.`, `আপনার এলাকায় বন্যা মাপা হয়েছে। আপনার গাড়ির ক্ষতি হয়েছে? পলিসি ${a.policyNumber}।`) : t(`A flood was measured in your area. Did anyone covered fall ill or get hurt? Your policy is ${a.policyNumber}.`, `আপনার এলাকায় বন্যা মাপা হয়েছে। কভারে থাকা কেউ অসুস্থ বা আহত হয়েছেন? পলিসি ${a.policyNumber}।`)}</p>
        <div className="row"><button className="primary" data-testid="flood-yes" disabled={busy} onClick={() => void act(() => post(`/v1/me/climate/asks/${a.id}`, { damaged: true }), t('We opened your claim. Add the bills or photos when you have them.', 'আমরা আপনার দাবি খুলেছি। বিল বা ছবি পেলে যোগ করুন।'))}>{t('Yes, start my claim', 'হ্যাঁ, আমার দাবি শুরু করুন')}</button><button data-testid="flood-no" disabled={busy} onClick={() => void act(() => post(`/v1/me/climate/asks/${a.id}`, { damaged: false }), t('Good to hear.', 'শুনে ভালো লাগল।'))}>{t('No', 'না')}</button></div></section>)}
      {v.covers.map((c) => (c.mayAsk || c.help) && <section className="card" key={c.coverId} data-testid="flood-help"><h2>{t(`Flood cover in ${s(c.areaName)}`, `${s(c.areaName)}-এর বন্যা কভার`)}</h2>
        {c.help ? <p data-testid="help-status">{c.help.status === 'PAID' ? t(`We sent ${formatTaka(c.help.amountPaisa ?? 0)} of help to your wallet.`, `আমরা ${formatTaka(c.help.amountPaisa ?? 0, 'bn')} সাহায্য আপনার ওয়ালেটে পাঠিয়েছি।`) : c.help.status === 'NOT_GIVEN' ? t('We looked at your request and could not give help this time.', 'আপনার আবেদন দেখেছি, এবার সাহায্য দিতে পারিনি।') : t('A person is looking at your request.', 'একজন কর্মী আপনার আবেদন দেখছেন।')}</p>
          : <><p className="muted">{t('Your cover has paid nothing. If your home was flooded anyway, you can ask the help fund. It is limited and not part of your cover.', 'আপনার কভার থেকে কোনো টাকা আসেনি। তবু ঘরে পানি উঠলে সাহায্য তহবিলে আবেদন করতে পারেন। এটি সীমিত এবং আপনার কভারের অংশ নয়।')}</p>
            <label htmlFor={`st-${c.coverId}`}>{t('What happened?', 'কী হয়েছে?')}</label><input id={`st-${c.coverId}`} value={story} onChange={(e) => setStory(e.target.value)} />
            <button data-testid="ask-help" disabled={busy || story.trim().length < 10} onClick={() => void act(() => post('/v1/me/climate/help', { coverId: c.coverId, story }), t('We received your request.', 'আপনার আবেদন পেয়েছি।'))}>{t('Ask for help', 'সাহায্য চান')}</button></>}
      </section>)}
      {v.areas.length > 0 && <section className="card"><label htmlFor="area">{t('Which river area do you live in? We only use it to ask you after a flood.', 'আপনি কোন নদী এলাকায় থাকেন? শুধু বন্যার পর খোঁজ নিতে ব্যবহার করব।')}</label>
        <select id="area" value={v.area ?? ''} disabled={busy} onChange={(e) => void act(() => d.put('/v1/me/area', { area: e.target.value }), t('Saved.', 'সংরক্ষণ হয়েছে।'))}><option value="" disabled>{t('Not in a river area', 'নদী এলাকায় নই')}</option>{v.areas.map((a) => <option key={a.code} value={a.code}>{s(a.name)}</option>)}</select></section>}
    </>
  );
}
