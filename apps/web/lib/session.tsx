'use client';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { messages, type Locale, type MessageKey } from '@rokkhok/shared';
import type { Session } from './api';

interface Ctx {
  locale: Locale; setLocale: (l: Locale) => void; t: (k: MessageKey) => string;
  session: Session | null; setSession: (s: Session | null) => void; ready: boolean;
}
const C = createContext<Ctx | null>(null);
const KEY = 'rokkhok.session', LKEY = 'rokkhok.locale';

export function AppProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>('en');
  const [session, setSessionState] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // POC only: tokens live in sessionStorage. The MVP moves to httpOnly cookies.
    try {
      const s = sessionStorage.getItem(KEY); if (s) setSessionState(JSON.parse(s));
      const l = localStorage.getItem(LKEY) as Locale | null; if (l === 'en' || l === 'bn') setLocaleState(l);
    } catch { /* ignore */ }
    setReady(true);
  }, []);
  useEffect(() => { document.documentElement.lang = locale; }, [locale]);

  const setLocale = useCallback((l: Locale) => { setLocaleState(l); localStorage.setItem(LKEY, l); }, []);
  const setSession = useCallback((s: Session | null) => {
    setSessionState(s);
    if (s) sessionStorage.setItem(KEY, JSON.stringify(s)); else sessionStorage.removeItem(KEY);
  }, []);
  const t = useCallback((k: MessageKey) => messages[locale][k], [locale]);
  const value = useMemo(() => ({ locale, setLocale, t, session, setSession, ready }), [locale, setLocale, t, session, setSession, ready]);
  return <C.Provider value={value}>{children}</C.Provider>;
}
export function useApp() {
  const v = useContext(C);
  if (!v) throw new Error('useApp outside AppProvider');
  return v;
}
