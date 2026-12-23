'use client';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useApp } from '@/lib/session';
import { words } from '@/components/ui';

/** Public policy authenticity check (target of the QR on the e-policy). Shows status only. */
export default function Verify() {
  const { number } = useParams<{ number: string }>(); const { locale } = useApp(), bn = locale === 'bn';
  const [v, setV] = useState<{ valid: boolean; status?: string; line?: string; endsAt?: string; regulatorId?: string } | null>(null);
  useEffect(() => { void api<typeof v>(`/v1/public/policies/verify/${number}`).then(setV); }, [number]);
  return (
    <section className="card">
      <h1>{bn ? 'পলিসি যাচাই' : 'Policy verification'}</h1>
      {!v ? <p>{bn ? 'যাচাই চলছে…' : 'Checking…'}</p> : v.valid ? <p role="status" data-testid="verified">{bn ? `✓ ${number} চালু আছে (${words(v.line ?? '', true)}, ${v.endsAt ? new Date(v.endsAt).toLocaleDateString('bn-BD') : ''} পর্যন্ত)। নিয়ন্ত্রকের আইডি ${v.regulatorId}।` : `✓ ${number} is in force (${v.line}, until ${v.endsAt?.slice(0, 10)}). Regulator ID ${v.regulatorId}.`}</p> : <p className="err" role="alert">{number} {bn ? 'চালু পলিসি নয়।' : 'is not an in-force policy.'}</p>}
    </section>
  );
}
