'use client';
import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { formatTaka } from '@rokkhok/shared';
import { useDesk } from '@/lib/desk';
import { ClimateOffer, type Offer } from '@/components/climate';

interface Summary { climate?: Offer; line: string; name: { en: string; bn?: string }; totalPaisa: number | null; expired: boolean; freeLookDays: number; graceDays: number; payments: { frequency: string; count: number; firstPaisa: number }[] }
const EVERY: Record<string, [string, string]> = { SINGLE: ['Once', 'একবারে'], ANNUAL: ['Whole year at once', 'পুরো বছর একবারে'], SEMI_ANNUAL: ['Every 6 months', 'প্রতি ৬ মাসে'], QUARTERLY: ['Every 3 months', 'প্রতি ৩ মাসে'], MONTHLY: ['Every month', 'প্রতি মাসে'] };

export default function Buy() {
  const { quoteId } = useParams<{ quoteId: string }>(); const { session, get, post, run, router, err, busy, bn, t, locale } = useDesk();
  const [q, setQ] = useState<Summary | null>(null); const [often, setOften] = useState('ANNUAL');
  const [nid, setNid] = useState(''); const [dob, setDob] = useState('1990-05-01'); const [car, setCar] = useState({ registration: '', chassis: '' });
  const [nom, setNom] = useState({ name: '', relation: 'SPOUSE', dob: '', appointeeName: '' });
  const [consent, setConsent] = useState(false); const [knows, setKnows] = useState(false); const [provider, setProvider] = useState('BKASH');
  useEffect(() => { if (session) void run(async () => { const s = await get<Summary>(`/v1/catalog/quotes/${quoteId}`); setQ(s); setOften(s.payments.some((p) => p.frequency === 'ANNUAL') ? 'ANNUAL' : s.payments[0]?.frequency ?? 'ANNUAL'); }); }, [session, quoteId, get, run]);
  if (!session) return null;
  const go = () => run(async () => {
    const nominees = nom.name ? [{ name: nom.name, relation: nom.relation, sharePct: 100, ...(nom.dob ? { dob: nom.dob } : {}), ...(nom.appointeeName ? { appointeeName: nom.appointeeName } : {}) }] : [];
    const p = await post<{ id: string; status: string }>('/v1/me/proposals', { quoteId, nid, dob, insured: q?.line === 'MOTOR' ? car : {}, nominees, consentAccepted: consent, paymentFrequency: often });
    if (p.status !== 'PAYMENT_PENDING') { router.push('/policies'); return; }
    router.push((await post<{ redirectUrl: string }>(`/v1/me/policies/${p.id}/pay`, { provider })).redirectUrl);
  });
  const pick = q?.payments.find((p) => p.frequency === often);
  return (
    <section className="card">
      <h1>{t('Proposal and payment', 'আবেদন ও পেমেন্ট')}</h1>
      {q && <div data-testid="buy-summary"><h2>{(bn && q.name.bn) || q.name.en}</h2>{q.totalPaisa !== null && <p className="price">{formatTaka(q.totalPaisa, locale)} <span className="muted">{q.climate?.danger === 'FLOOD' ? t('for one season', 'এক মৌসুমের জন্য') : t('a year', 'বছরে')}</span></p>}<p><a href={`/wording/quote/${quoteId}`}>{t('Read the full policy', 'পুরো শর্ত পড়ুন')}</a></p>
        {q.climate && <ClimateOffer o={q.climate} bn={bn} />}
        {q.expired && <p className="err">{t('This quote has expired. Please get a new one.', 'এই কোটের মেয়াদ শেষ। নতুন কোট নিন।')}</p>}
        {q.payments.length > 1 && <><label htmlFor="often">{t('How do you want to pay?', 'কীভাবে দিতে চান?')}</label>
          <select id="often" value={often} onChange={(e) => setOften(e.target.value)}>{q.payments.map((p) => <option key={p.frequency} value={p.frequency}>{EVERY[p.frequency]?.[bn ? 1 : 0] ?? p.frequency}: {p.count > 1 ? `${p.count} × ${formatTaka(p.firstPaisa, locale)}` : formatTaka(p.firstPaisa, locale)}</option>)}</select>
          <p className="muted" data-testid="pay-note">{pick && pick.count > 1 ? t(`No extra charge. If you miss a payment, your cover goes on for ${q.graceDays} days and then ends.`, `বাড়তি খরচ নেই। কিস্তি বাদ পড়লে কভার আরও ${q.graceDays.toLocaleString('bn-BD')} দিন চলে, তারপর শেষ হয়।`) : t(`You can cancel within ${q.freeLookDays} days for a full refund.`, `${q.freeLookDays.toLocaleString('bn-BD')} দিনের মধ্যে বাতিল করলে পুরো টাকা ফেরত।`)}</p></>}</div>}
      <label htmlFor="nid">{t('NID (10/13/17 digits)', 'জাতীয় পরিচয়পত্র নম্বর (১০/১৩/১৭ সংখ্যা)')}</label><input id="nid" value={nid} onChange={(e) => setNid(e.target.value)} inputMode="numeric" />
      <label htmlFor="dob">{t('Date of birth', 'জন্ম তারিখ')}</label><input id="dob" type="date" value={dob} onChange={(e) => setDob(e.target.value)} />
      {q?.line === 'MOTOR' && <div className="grid"><div><label htmlFor="reg">{t('Registration number', 'রেজিস্ট্রেশন নম্বর')}</label><input id="reg" value={car.registration} onChange={(e) => setCar({ ...car, registration: e.target.value })} /></div><div><label htmlFor="chs">{t('Chassis number', 'চেসিস নম্বর')}</label><input id="chs" value={car.chassis} onChange={(e) => setCar({ ...car, chassis: e.target.value })} /></div></div>}
      {q?.line !== 'CLIMATE' && <><h2 style={{ marginTop: '1.75rem' }}>{t('Nominee (optional for health and motor, required for life)', 'নমিনি (স্বাস্থ্য ও মোটরে ঐচ্ছিক, জীবন বীমায় আবশ্যক)')}</h2>
      <div className="grid">
        <div><label htmlFor="nn">{t('Name', 'নাম')}</label><input id="nn" value={nom.name} onChange={(e) => setNom({ ...nom, name: e.target.value })} /></div>
        <div><label htmlFor="nd">{t('Date of birth', 'জন্ম তারিখ')}</label><input id="nd" type="date" value={nom.dob} onChange={(e) => setNom({ ...nom, dob: e.target.value })} /></div>
        <div><label htmlFor="na">{t('Appointee (if minor)', 'অভিভাবক (নাবালক হলে)')}</label><input id="na" value={nom.appointeeName} onChange={(e) => setNom({ ...nom, appointeeName: e.target.value })} /></div>
      </div>
      </>}
      <label htmlFor="prov">{t('Pay with', 'পেমেন্ট মাধ্যম')}</label>
      <select id="prov" value={provider} onChange={(e) => setProvider(e.target.value)}><option value="BKASH">bKash</option><option value="NAGAD">Nagad</option><option value="SSLCOMMERZ">SSLCOMMERZ</option></select>
      <label className="check">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} id="consent" />
        {t('I consent to sharing my details with the insurer to issue this policy.', 'আমি পলিসি ইস্যুর জন্য আমার তথ্য বীমা কোম্পানিকে দেওয়ায় সম্মত।')}
      </label>
      {q?.climate && <label className="check"><input type="checkbox" id="knows" checked={knows} onChange={(e) => setKnows(e.target.checked)} />{t('I understand that I can have damage and get nothing if the line is not crossed.', 'আমি বুঝেছি, সীমা পার না হলে আমার ক্ষতি হলেও টাকা না পেতে পারি।')}</label>}
      {err && <p className="err" role="alert">{err}</p>}
      <div className="row" style={{ marginTop: '.8rem' }}><button className="primary" disabled={busy || (!!q?.climate && (!knows || !q.climate.open))} onClick={() => void go()}>{t('Continue to payment', 'এগিয়ে যান')}</button></div>
      <p className="muted">{t('Sandbox: NID ending 0000 simulates an e-KYC mismatch. No real money moves.', 'পরীক্ষামূলক: ০০০০ দিয়ে শেষ হওয়া নম্বর পরিচয় না মেলার উদাহরণ। আসল টাকা লেনদেন হয় না।')}</p>
    </section>
  );
}
