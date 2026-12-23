'use client';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from './api';
import { useApp } from './session';

export const problem = (e: unknown) => (e instanceof ApiError ? [e.message, e.body?.reason].filter(Boolean).join(': ') : e instanceof Error ? e.message : 'Network error');

/** What every signed-in screen needs: the session, one place for errors and messages, and the API with the token on it. */
export function useDesk() {
  const { session, ready, locale } = useApp(); const router = useRouter();
  const [err, setErr] = useState(''); const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false);
  const token = session?.accessToken ?? null;
  useEffect(() => { if (ready && !session) router.replace('/login'); }, [ready, session, router]);
  const get = useCallback(<T,>(path: string) => api<T>(path, { token }), [token]);
  const post = useCallback(<T,>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body, token }), [token]);
  const put = useCallback(<T,>(path: string, body: unknown = {}) => api<T>(path, { method: 'PUT', body, token }), [token]);
  /** Runs one action: clears old messages, blocks double clicks, shows the result or the reason it failed. */
  const run = useCallback(async (f: () => Promise<unknown>, done = '') => { setErr(''); setMsg(''); setBusy(true); try { await f(); setMsg(done); return true; } catch (e) { setErr(problem(e)); return false; } finally { setBusy(false); } }, []);
  const roles = useMemo(() => session?.memberships.find((m) => m.id === session.activeMembershipId)?.roles ?? [], [session]);
  return { session, token, router, locale, bn: locale === 'bn', t: (en: string, bn: string) => (locale === 'bn' ? bn : en), can: (...r: string[]) => r.some((x) => roles.includes(x)), err, msg, busy, get, post, put, run };
}
/** The date in Dhaka, whatever the clock of the computer says. A plain date stays as it is. */
export const day = (s?: string | null) => (!s ? '—' : s.length <= 10 ? s : new Date(new Date(s).getTime() + 6 * 3600000).toISOString().slice(0, 10));
