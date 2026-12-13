'use client';
import { useApp } from '@/lib/session';

export function SandboxBanner() {
  const { t } = useApp();
  return <div className="sandbox" role="status">{t('sandbox')}</div>;
}
export function LocaleToggle() {
  const { locale, setLocale } = useApp();
  return (
    <div className="seg" role="group" aria-label="Language">
      <button className={locale === 'en' ? 'on' : ''} onClick={() => setLocale('en')} aria-pressed={locale === 'en'}>EN</button>
      <button className={locale === 'bn' ? 'on' : ''} onClick={() => setLocale('bn')} aria-pressed={locale === 'bn'}>বাংলা</button>
    </div>
  );
}
