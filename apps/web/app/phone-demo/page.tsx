'use client';
import { useState } from 'react';
import { api, ApiError } from '@/lib/api';
import { useApp } from '@/lib/session';

interface Line { who: 'you' | 'us'; text: string }

/** Stands in for a telephone while no real line is connected: type what you would say, press keys as on a phone. */
export default function PhoneDemo() {
  const { locale } = useApp(), bn = locale === 'bn', t = (en: string, b: string) => (bn ? b : en);
  const [from, setFrom] = useState('+8801700000019'); const [id, setId] = useState<string | null>(null); const [lines, setLines] = useState<Line[]>([]); const [text, setText] = useState(''); const [keys, setKeys] = useState(''); const [noisy, setNoisy] = useState(false); const [over, setOver] = useState(false); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false);
  const go = async (f: () => Promise<void>) => { setErr(''); setBusy(true); try { await f(); } catch (e) { setErr(e instanceof ApiError ? e.message : t('Network error', 'নেটওয়ার্কে সমস্যা')); } finally { setBusy(false); } };
  const call = () => go(async () => { const c = await api<{ id: string; say: string }>('/v1/demo/phone/calls', { body: { from } }); setId(c.id); setOver(false); setLines([{ who: 'us', text: c.say }]); });
  const send = (body: { keys: string } | { say: string }) => go(async () => {
    const r = await api<{ say: string; status: string }>(`/v1/demo/phone/calls/${id}`, { body: { ...body, ...('say' in body && noisy ? { noise: 0.4 } : {}) } });
    setLines((x) => [...x, { who: 'you', text: 'say' in body ? body.say : t('keys pressed', 'বোতাম চাপা হয়েছে') }, { who: 'us', text: r.say }]); setText(''); setKeys(''); setOver(r.status !== 'CONSENT' && r.status !== 'OPEN');
  });
  return (
    <section className="card"><h1>{t('Phone line', 'ফোন লাইন')}</h1><p className="muted">{t('A stand-in for a telephone: no sound, no real calls, invented data. In the demo the code sent by SMS is 123456.', 'টেলিফোনের বিকল্প: কোনো শব্দ বা আসল কল নেই, তথ্য বানানো। ডেমোতে SMS-এর কোড 123456।')}</p>
      {err && <p className="err" role="alert">{err}</p>}
      <label htmlFor="from">{t('Calling from', 'যে নম্বর থেকে')}</label><input id="from" value={from} onChange={(e) => setFrom(e.target.value)} />
      <div className="row" style={{ marginTop: '.5rem' }}><button className="primary" data-testid="call" disabled={busy} onClick={() => void call()}>{t('Call', 'কল করুন')}</button></div>
      <div aria-live="polite" data-testid="call-lines">{lines.map((l, i) => <p key={i} className={l.who === 'us' ? 'said' : 'muted'} style={{ whiteSpace: 'pre-wrap' }}><strong>{l.who === 'us' ? t('Phone line', 'ফোন লাইন') : t('You', 'আপনি')}:</strong> {l.text}</p>)}</div>
      {id && !over && <>
        <label htmlFor="say">{t('Say something', 'কিছু বলুন')}</label><div className="row"><input id="say" value={text} onChange={(e) => setText(e.target.value)} placeholder="আমার টাকা কই?" /><button data-testid="say" disabled={busy || !text.trim()} onClick={() => void send({ say: text })}>{t('Speak', 'বলুন')}</button></div>
        <label className="check"><input type="checkbox" checked={noisy} onChange={(e) => setNoisy(e.target.checked)} />{t('Noisy line: some words are lost', 'লাইনে গোলমাল: কিছু কথা হারায়')}</label>
        <label htmlFor="keys">{t('Keypad', 'বোতাম')}</label><div className="row"><input id="keys" inputMode="numeric" value={keys} onChange={(e) => setKeys(e.target.value.replace(/\D/g, '').slice(0, 8))} /><button data-testid="press" disabled={busy || !keys} onClick={() => void send({ keys })}>{t('Press', 'চাপুন')}</button></div>
      </>}
      {over && <p role="status">{t('The call has ended.', 'কল শেষ হয়েছে।')}</p>}
    </section>
  );
}
