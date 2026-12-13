'use client';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

/** Public policy authenticity check (target of the QR on the e-policy). Shows status only. */
export default function Verify() {
  const { number } = useParams<{ number: string }>();
  const [v, setV] = useState<{ valid: boolean; status?: string; line?: string; endsAt?: string; regulatorId?: string } | null>(null);
  useEffect(() => { void api<typeof v>(`/v1/public/policies/verify/${number}`).then(setV); }, [number]);
  return (
    <section className="card">
      <h1>Policy verification</h1>
      {!v ? <p>Checking…</p> : v.valid ? <p role="status" data-testid="verified">✓ {number} is in force ({v.line}, until {v.endsAt?.slice(0, 10)}). Regulator ID {v.regulatorId}.</p> : <p className="err" role="alert">{number} is not an in-force policy.</p>}
    </section>
  );
}
