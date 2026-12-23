'use client';
import { Smartphone } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface Sms { id: string; toMobile: string; body: string; createdAt: string }

/** Demo-only "fake phone": shows the SMS messages the mock gateway would have sent. */
export function PhonePanel({ mobile, refreshKey }: { mobile: string; refreshKey: number }) {
  const [msgs, setMsgs] = useState<Sms[]>([]);
  useEffect(() => {
    if (!mobile) return;
    api<Sms[]>(`/v1/demo/sms?mobile=${encodeURIComponent(mobile)}`).then(setMsgs).catch(() => setMsgs([]));
  }, [mobile, refreshKey]);
  return (
    <div className="phone" aria-label="Demo phone">
      <strong><Smartphone className="icon" aria-hidden="true" />{mobile || '—'}</strong>
      {msgs.length === 0 && <div className="msg">No messages yet</div>}
      {msgs.slice(0, 3).map((m) => <div className="msg" key={m.id}>{m.body}</div>)}
    </div>
  );
}
