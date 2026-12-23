'use client';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { problem } from '@/lib/desk';

export interface Msg { id: string; seq: number; author: 'USER' | 'AGENT' | 'PERSON'; text: string; data: Record<string, any>; at: string }
export interface Conversation { id: string; agent: string; status: 'OPEN' | 'WAITING_PERSON' | 'ANSWERED'; disclosure: string; notice: string | null; messages: Msg[]; person?: string | null }
const half = (s: string, bn: boolean) => { const p = s.split(' / '); return p.length === 2 ? p[bn ? 1 : 0] : s; };

export function Bubbles({ c, bn, me = 'USER', extra }: { c: Conversation; bn: boolean; me?: 'USER' | 'STAFF'; extra?: (m: Msg, last: boolean) => ReactNode }) {
  const who = (a: Msg['author']) => (a === 'AGENT' ? (bn ? 'এআই সহকারী' : 'AI assistant') : a === 'PERSON' ? (bn ? 'আমাদের কর্মী' : 'Our staff') : me === 'USER' ? (bn ? 'আপনি' : 'You') : c.person ?? 'Customer');
  return <div className="talk" role="log" aria-live="polite">{c.messages.map((m, i) => <div key={m.id} className={`bubble ${m.author.toLowerCase()}`} data-testid={`msg-${m.author}`}><small>{who(m.author)}</small><div data-testid={m.author === 'AGENT' ? 'assistant-reply' : undefined}>{m.text}</div>{extra?.(m, i === c.messages.length - 1)}</div>)}</div>;
}

/** A conversation with one AI worker. The customer always knows it is an AI, and can call a person at any point. */
export function Talk({ agent, token, bn, title, hint, label, insurer, extra, onChange, refresh = 0 }: { agent: string; token: string | null; bn: boolean; title: string; hint: string; label: string; insurer?: string; extra?: (m: Msg, last: boolean) => ReactNode; onChange?: () => void; refresh?: number }) {
  const [c, setC] = useState<Conversation | null>(null); const [text, setText] = useState(''); const [busy, setBusy] = useState(false); const [err, setErr] = useState(''); const end = useRef<HTMLDivElement>(null);
  const t = (en: string, b: string) => (bn ? b : en);
  // Continue where the person stopped, on this or another device.
  useEffect(() => { if (token) api<Conversation[]>('/v1/conversations', { token }).then((l) => setC((now) => l.find((x) => (now ? x.id === now.id : x.agent === agent)) ?? now)).catch((e) => setErr(problem(e))); }, [token, agent, refresh]);
  useEffect(() => { const box = end.current?.parentElement?.querySelector('.talk'); if (box) box.scrollTop = box.scrollHeight; }, [c]);
  const run = async (f: () => Promise<Conversation>) => { setErr(''); setBusy(true); try { setC(await f()); setText(''); onChange?.(); } catch (e) { setErr(problem(e)); } finally { setBusy(false); } };
  const send = () => run(() => (c ? api(`/v1/conversations/${c.id}/messages`, { body: { message: text }, token }) : api('/v1/conversations', { body: { agent, message: text, ...(insurer ? { insurer } : {}) }, token })));
  return (
    <section className="card" data-testid={`talk-${agent}`}>
      <h2>{title}</h2>
      {c && <Bubbles c={c} bn={bn} extra={extra} />}<div ref={end} />
      {c?.notice && <p role="status" data-testid="talk-notice">{half(c.notice, bn)}</p>}
      <form className="row" onSubmit={(e) => { e.preventDefault(); if (text.trim()) void send(); }}>
        <input aria-label={label} style={{ flex: 1, minWidth: '12rem' }} value={text} maxLength={500} placeholder={hint} onChange={(e) => setText(e.target.value)} />
        <button className="primary" disabled={busy || !text.trim()} data-testid="talk-send">{busy ? t('Working…', 'অপেক্ষা করুন…') : t('Send', 'পাঠান')}</button>
        {c && c.status === 'OPEN' && <button type="button" disabled={busy} data-testid="talk-person" onClick={() => void run(() => api(`/v1/conversations/${c.id}/person`, { method: 'POST', body: {}, token }))}>{t('Talk to a person', 'মানুষের সাথে কথা')}</button>}
        {c && <button type="button" disabled={busy} data-testid="talk-new" onClick={() => { setC(null); setText(''); }}>{t('Start again', 'নতুন করে শুরু')}</button>}
      </form>
      {err && <p className="err" role="alert">{err}</p>}
      <p className="muted">{t('You are talking to an AI assistant. It never decides a claim, and every price comes from our own records.', 'আপনি একটি এআই সহকারীর সাথে কথা বলছেন। এটি কখনও দাবির সিদ্ধান্ত নেয় না, আর সব দাম আসে আমাদের নিজস্ব তথ্য থেকে।')}</p>
    </section>
  );
}
