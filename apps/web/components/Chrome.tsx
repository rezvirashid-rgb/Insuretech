'use client';
import { LogOut } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { menuOf } from '@/lib/nav';
import { useApp } from '@/lib/session';
import { Avatar, Mark, words } from './ui';

export function LocaleToggle() {
  const { locale, setLocale } = useApp();
  return (
    <div className="seg" role="group" aria-label="Language">
      <button className={locale === 'en' ? 'on' : ''} onClick={() => setLocale('en')} aria-pressed={locale === 'en'}>EN</button>
      <button className={locale === 'bn' ? 'on' : ''} onClick={() => setLocale('bn')} aria-pressed={locale === 'bn'}>বাংলা</button>
    </div>
  );
}

/** The frame around every page: brand, language, who is signed in, and the menu of that person's portal. */
export function Shell({ children }: { children: ReactNode }) {
  const { session, setSession, t, locale } = useApp(); const path = usePathname(), router = useRouter(), bn = locale === 'bn';
  const active = session?.memberships.find((m) => m.id === session.activeMembershipId);
  const groups = active ? menuOf(active.portal, active.roles) : [], customer = active?.portal === 'customer';
  /* On a phone the menu is one long row: bring the open page into view without moving the page itself. */
  const rail = useRef<HTMLElement>(null), menu = groups.length;
  useEffect(() => { const r = rail.current, on = r?.querySelector<HTMLElement>('[aria-current]'); if (r && on && r.scrollWidth > r.clientWidth) r.scrollLeft = on.offsetLeft - r.offsetLeft - 16; }, [path, menu]);
  const logout = async () => { try { await api('/v1/auth/logout', { method: 'POST', body: {}, token: session!.accessToken }); } finally { setSession(null); router.replace('/login'); } };
  const links = (g: (typeof groups)[number]) => g.items.map(({ icon: Icon, ...x }) => <Link key={x.en} href={x.href!} aria-current={path === x.href ? 'page' : undefined}><Icon className="icon" aria-hidden="true" />{bn ? x.bn : x.en}</Link>);
  return (
    <div className={customer ? 'customer' : undefined}>
      <div className="sandbox" role="status">{t('sandbox')}</div>
      <header className="top">
        <Link className="brand" href="/"><Mark />{bn ? 'রক্ষক' : 'Rokkhok'} <small>{bn ? 'Rokkhok' : 'রক্ষক'}</small></Link>
        {customer && <nav className="tabs" aria-label={bn ? 'মেনু' : 'Menu'}>{groups.map(links)}</nav>}
        <div className="end">
          <LocaleToggle />
          {session && active && <>
            <div className="who"><Avatar name={session.user.name} /><span>{session.user.name}<small>{customer ? words('CUSTOMER', bn) : active.organizationName}</small></span></div>
            <button className="quiet signout" onClick={() => void logout()} aria-label={t('logout')}><LogOut className="icon" aria-hidden="true" /><span>{t('logout')}</span></button>
          </>}
        </div>
      </header>
      <div className={`frame ${groups.length && !customer ? 'staff' : ''}`}>
        {groups.length > 0 && !customer && <nav ref={rail} className="rail" aria-label={bn ? 'মেনু' : 'Menu'}>{groups.map((g) => [<p key={`${g.en}-title`}>{bn ? g.bn : g.en}</p>, ...links(g)])}</nav>}
        <main>{children}</main>
      </div>
    </div>
  );
}
