'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { PhonePanel } from '@/components/PhonePanel';
import { api, ApiError, type Persona, type Session } from '@/lib/api';
import { useApp } from '@/lib/session';

export default function LoginPage() {
  const { t, locale, setSession, session, ready } = useApp();
  const router = useRouter();
  const [mobile, setMobile] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'mobile' | 'otp'>('mobile');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [personas, setPersonas] = useState<Persona[]>([]);
  const [tick, setTick] = useState(0);

  useEffect(() => { if (ready && session) router.replace('/portal'); }, [ready, session, router]);
  useEffect(() => { api<Persona[]>('/v1/demo/personas').then(setPersonas).catch(() => setPersonas([])); }, []);

  async function run<T>(fn: () => Promise<T>): Promise<T | undefined> {
    setBusy(true); setError('');
    try { return await fn(); } catch (e) { setError(e instanceof ApiError ? e.message : 'Network error'); } finally { setBusy(false); }
  }
  const sendOtp = () => run(async () => { await api('/v1/auth/otp/request', { body: { mobile } }); setStep('otp'); setTick((x) => x + 1); });
  const verify = () => run(async () => {
    const s = await api<Session>('/v1/auth/otp/verify', { body: { mobile, code } });
    setSession(s); router.replace('/portal');
  });
  const loginAs = (p: Persona) => run(async () => {
    const s = await api<Session>('/v1/demo/login-as', { body: { userId: p.userId, membershipId: p.membershipId } });
    setSession(s); router.replace('/portal');
  });

  return (
    <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit,minmax(300px,1fr))' }}>
      <section className="card">
        <h1>{t('login')}</h1>
        <form onSubmit={(e) => { e.preventDefault(); void (step === 'mobile' ? sendOtp() : verify()); }}>
          <label htmlFor="mobile">{t('mobile')}</label>
          <input id="mobile" inputMode="tel" autoComplete="tel" placeholder="01XXXXXXXXX" value={mobile}
                 onChange={(e) => setMobile(e.target.value)} disabled={step === 'otp'} />
          {step === 'otp' && (<>
            <label htmlFor="otp">{t('otp')}</label>
            <input id="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code}
                   onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          </>)}
          <div className="row" style={{ marginTop: '.8rem' }}>
            <button className="primary" disabled={busy || !mobile || (step === 'otp' && code.length !== 6)}>
              {step === 'mobile' ? t('sendOtp') : t('verify')}
            </button>
            {step === 'otp' && <button type="button" onClick={() => { setStep('mobile'); setCode(''); }}>←</button>}
          </div>
          {error && <p className="err" role="alert">{error}</p>}
        </form>
        <p className="muted">{t('tagline')}</p>
        <PhonePanel mobile={mobile} refreshKey={tick} />
      </section>

      {personas.length > 0 && (
        <section className="card">
          <h2>{t('persona')}</h2>
          <div className="grid" style={{ gridTemplateColumns: '1fr' }}>
            {personas.map((p) => (
              <button className="persona" key={p.membershipId} onClick={() => void loginAs(p)} disabled={busy}>
                {locale === 'bn' && p.nameBn ? p.nameBn : p.name}
                <small>{p.organization} · {p.roles.join(', ')}</small>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
