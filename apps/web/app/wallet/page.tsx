'use client';
import { useCallback, useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { Status } from '@/components/ui';
import { day, useDesk } from '@/lib/desk';

interface Mine { wallet: { provider: string; mobile: string; confirmedAt: string; nameCheck: string } | null; signInMobile: string | null; waiting: { id: string; title: string; amountPaisa: number; status: string; needsWallet: boolean; rail: string }[] }
const COMPANY: Record<string, [string, string]> = { BKASH: ['bKash', 'বিকাশ'], NAGAD: ['Nagad', 'নগদ'], ROCKET: ['Rocket', 'রকেট'] };

/** Where this customer wants to be paid. Only they can change it, with a code sent to the new number. */
export default function WalletPage() {
  const { session, get, post, run, t, bn, locale, err, msg, busy } = useDesk(); const [m, setM] = useState<Mine | null>(null); const [f, setF] = useState({ provider: 'BKASH', mobile: '' }); const [wait, setWait] = useState<{ id: string; sentTo: string } | null>(null); const [code, setCode] = useState('');
  const load = useCallback(async () => setM(await get<Mine>('/v1/me/wallet')), [get]);
  useEffect(() => { if (session) void run(load); }, [session, load, run]);
  if (!session) return null;
  const name = (p: string) => COMPANY[p]?.[bn ? 1 : 0] ?? p;
  return (
    <>
      <h1>{t('My wallet', 'আমার ওয়ালেট')}</h1>{err && <p className="err" role="alert">{err}</p>}{msg && <p role="status">{msg}</p>}
      <section className="card"><h2>{t('Where we send your money', 'আপনার টাকা কোথায় যাবে')}</h2>
        {m && (m.wallet ? <p data-testid="my-wallet"><strong>{name(m.wallet.provider)} {m.wallet.mobile}</strong> <span className="muted">{t('since', 'চালু')} {day(m.wallet.confirmedAt)}</span></p> : <p data-testid="my-wallet">{t(`You have not chosen a wallet. We use bKash on the number you sign in with: ${m.signInMobile ?? ''}.`, `আপনি এখনো ওয়ালেট বেছে নেননি। যে নম্বরে সাইন ইন করেন, সেই নম্বরের বিকাশে টাকা যাবে: ${m.signInMobile ?? ''}।`)}</p>)}
        {m?.wallet?.nameCheck === 'DIFFERENT' && <p className="muted">{t('This wallet has another name than your policy. Our staff will check it before the next payment.', 'এই ওয়ালেটের নাম আপনার পলিসির নামের সঙ্গে মেলে না। পরের টাকা পাঠানোর আগে আমাদের কর্মী যাচাই করবেন।')}</p>}
        <p className="muted">{t('We never ask for your PIN. Large amounts go by bank transfer.', 'আমরা কখনো আপনার পিন চাই না। বড় অঙ্কের টাকা ব্যাংকে পাঠানো হয়।')}</p></section>
      <section className="card"><h2>{t('Choose another wallet', 'অন্য ওয়ালেট বেছে নিন')}</h2>
        {!wait ? <><div className="grid"><div><label htmlFor="w-co">{t('Company', 'কোম্পানি')}</label><select id="w-co" value={f.provider} onChange={(e) => setF({ ...f, provider: e.target.value })}>{Object.keys(COMPANY).map((k) => <option key={k} value={k}>{name(k)}</option>)}</select></div>
          <div><label htmlFor="w-no">{t('Mobile number', 'মোবাইল নম্বর')}</label><input id="w-no" inputMode="tel" autoComplete="tel" placeholder="01XXXXXXXXX" value={f.mobile} onChange={(e) => setF({ ...f, mobile: e.target.value })} /></div></div>
          <p><button className="primary" data-testid="wallet-send" disabled={busy || f.mobile.trim().length < 11} onClick={() => void run(async () => setWait(await post('/v1/me/wallet', f)))}>{t('Send a code to this number', 'এই নম্বরে কোড পাঠান')}</button></p></>
        : <><p>{t(`We sent a code to ${wait.sentTo}. Type it here.`, `${wait.sentTo} নম্বরে একটি কোড পাঠানো হয়েছে। এখানে লিখুন।`)}</p><div className="row"><input aria-label={t('Code', 'কোড')} inputMode="numeric" autoComplete="one-time-code" maxLength={6} data-testid="wallet-code" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} />
          <button className="primary" data-testid="wallet-confirm" disabled={busy || code.length !== 6} onClick={() => void run(async () => { setM(await post<Mine>(`/v1/me/wallet/${wait.id}/confirm`, { code })); setWait(null); setCode(''); setF({ ...f, mobile: '' }); }, t('Saved. A new wallet is checked by a person if a payment is due within three days.', 'সংরক্ষণ হয়েছে। তিন দিনের মধ্যে টাকা পাঠানোর থাকলে একজন কর্মী নতুন ওয়ালেটটি যাচাই করবেন।'))}>{t('Confirm', 'নিশ্চিত করুন')}</button><button onClick={() => { setWait(null); setCode(''); }}>{t('Back', 'ফিরে যান')}</button></div></>}</section>
      {m && m.waiting.length > 0 && <section className="card"><h2>{t('Money on its way to you', 'আপনার কাছে আসছে')}</h2><ul>{m.waiting.map((x) => <li key={x.id} data-testid="money-waiting">{bn ? x.title.replace('Claim', 'দাবি').replace('Refund', 'ফেরত') : x.title}: {formatTaka(x.amountPaisa, locale)} {x.needsWallet ? <strong>{t('Please choose another wallet. This one did not accept the money.', 'অন্য ওয়ালেট বেছে নিন। আগেরটিতে টাকা পৌঁছায়নি।')}</strong> : <Status v={x.status} />}</li>)}</ul></section>}
    </>
  );
}
