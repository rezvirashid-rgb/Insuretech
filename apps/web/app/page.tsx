'use client';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useApp } from '@/lib/session';

export default function Home() {
  const { session, ready, t } = useApp();
  const router = useRouter();
  useEffect(() => { if (ready) router.replace(session ? '/portal' : '/login'); }, [ready, session, router]);
  return <p className="muted">{t('tagline')}…</p>;
}
