'use client';
import type { ReactNode } from 'react';
import { useApp } from '@/lib/session';

export type Tone = 'ok' | 'warn' | 'bad' | 'info' | '';
const TONES: Record<Exclude<Tone, ''>, string[]> = {
  ok: ['IN_FORCE', 'ACTIVE', 'APPROVED', 'PAID', 'LIVE', 'CAPTURED', 'RELEASED', 'SYNCED', 'MATCH', 'RESOLVED', 'ELIGIBLE', 'BALANCED', 'INTACT', 'CLEARED', 'DONE', 'SETTLED', 'COMPLETED', 'FILED', 'POSTED', 'CLOSED', 'LOW'],
  warn: ['PAYMENT_PENDING', 'APPROVAL_PENDING', 'UW_REFERRED', 'REFERRED', 'PENDING', 'WAITING_PERSON', 'MEDIUM', 'IN_REVIEW', 'PENDING_RELEASE', 'PENDING_INSTRUCTION', 'DUE', 'OVERDUE', 'WARN', 'PLANNED', 'SIGNED', 'PROPOSED', 'PARTLY_FAILED', 'UNCLEAR'],
  bad: ['REJECTED', 'DECLINED', 'LAPSED', 'FAILED', 'HIGH', 'SUSPENDED', 'MISMATCH', 'NOT ELIGIBLE', 'NOT BALANCED', 'ESCALATED', 'DENIED', 'LICENCE EXPIRED', 'REPUDIATED'],
  info: ['INTIMATED', 'UNDER_REVIEW', 'PAYMENT_INSTRUCTED', 'REQUESTED', 'OPEN', 'OFFERED', 'SENDING', 'SENT', 'READY', 'SUBMITTED', 'INVITED', 'DRAFT', 'RUNNING'],
};
const TONE_OF = new Map(Object.entries(TONES).flatMap(([t, l]) => l.map((x) => [x, t as Tone] as const)));
/** Names that plain "words from the code" would get wrong. */
const EN: Record<string, string> = { CALL_BACK: 'Waits for a call', CALLED_BACK: 'Called back', REFUSED: 'Refused', PARAMETRIC: 'Paid on a measurement', ASKED: 'Waiting', GIVEN: 'Waits for release', NOT_GIVEN: 'Not given', UW_REFERRED: 'With our underwriter', INTIMATED: 'Received', INSURER_ADMIN: 'Insurer admin', CORPORATE_HR: 'HR', BANK_RM: 'Bank relationship manager', BROKER_USER: 'Broker', GARAGE_USER: 'Garage', REGULATOR_VIEWER: 'Regulator', AI: 'AI', HR: 'HR', LEGACY: 'Old system', SENDING: 'On its way', UNCLEAR: 'No answer yet', NOT_IN_BOOKS: 'Not in our books', AMOUNT_DIFFERS: 'Same reference, other amount', DOUBLE: 'Paid twice', TO_RETURN: 'We must send this back', ACCEPT: 'Accepted', REFER: 'Sent to an underwriter', DECLINE: 'Declined', CANNOT_PRICE: 'No price possible' };
const BN: Record<string, string> = { REFUSED: 'দেওয়া হয়নি', PARAMETRIC: 'পরিমাপে পরিশোধ', SENDING: 'পাঠানো হচ্ছে', READY: 'পাঠানো হচ্ছে', SENT: 'পাঠানো হচ্ছে', UNCLEAR: 'পাঠানো হচ্ছে', IN_FORCE: 'চালু', PAYMENT_PENDING: 'পেমেন্ট বাকি', UW_REFERRED: 'আন্ডাররাইটার দেখছেন', DECLINED: 'গ্রহণ করা হয়নি', CANCELLED: 'বাতিল', EXPIRED: 'মেয়াদ শেষ', LAPSED: 'বন্ধ হয়ে গেছে', INTIMATED: 'পাওয়া গেছে', UNDER_REVIEW: 'যাচাই চলছে', APPROVAL_PENDING: 'অনুমোদনের অপেক্ষায়', APPROVED: 'অনুমোদিত', REJECTED: 'প্রত্যাখ্যাত', PAYMENT_INSTRUCTED: 'পেমেন্ট প্রক্রিয়াধীন', PAID: 'পরিশোধিত', WITHDRAWN: 'প্রত্যাহার', HEALTH: 'স্বাস্থ্য', MOTOR: 'মোটর', LIFE: 'জীবন', CASHLESS: 'ক্যাশলেস', REIMBURSEMENT: 'টাকা ফেরত', DEATH: 'মৃত্যু', CUSTOMER: 'গ্রাহক', REFUNDED: 'ফেরত দেওয়া হয়েছে', CAPTURED: 'পাওয়া গেছে', OPEN: 'খোলা', RESOLVED: 'সমাধান হয়েছে', PENDING: 'বাকি', ACCEPT: 'গ্রহণযোগ্য', REFER: 'আন্ডাররাইটার দেখবেন', DECLINE: 'গ্রহণ করা যাবে না', RATING_ERROR: 'দাম বের করা যায়নি', ESCALATED: 'উপরের ধাপে পাঠানো হয়েছে', IN_PROGRESS: 'কাজ চলছে', CLOSED: 'বন্ধ', FAILED: 'ব্যর্থ', CLAIM_REJECTED: 'দাবি প্রত্যাখ্যান', CLAIM_DELAY: 'দাবিতে দেরি', PAYMENT: 'পেমেন্ট', POLICY_SERVICE: 'পলিসির সেবা', MIS_SELLING: 'ভুল বুঝিয়ে বিক্রি', OTHER: 'অন্যান্য' };

/** A code such as PAYMENT_PENDING in words a person would use. */
export const words = (code: string, bn = false) => (bn && BN[code]) || EN[code] || (/^[A-Z][A-Z_]*$/.test(code) ? code.charAt(0) + code.slice(1).toLowerCase().replaceAll('_', ' ') : code);

export function Words({ v }: { v: string }) { return <>{words(v, useApp().locale === 'bn')}</>; }
/** A status: words first, colour second. The raw code stays in data-code for tests and support. */
export function Status({ v, tone, children, ...rest }: { v: string; tone?: Tone; children?: ReactNode; 'data-testid'?: string }) {
  return <span className={`chip ${tone ?? TONE_OF.get(v) ?? ''}`} data-code={v} {...rest}><Words v={v} />{children}</span>;
}
export function Stat({ label, value, tone = '' }: { label: ReactNode; value: ReactNode; tone?: '' | 'warn' | 'bad' }) {
  return <div className={`stat ${tone}`}><span>{label}</span> <strong>{value}</strong></div>;
}
export const initials = (name: string) => name.split(/\s+/).filter((w) => /^\p{L}/u.test(w)).slice(0, 2).map((w) => Array.from(w)[0]).join('').toUpperCase();
export function Avatar({ name }: { name: string }) { return <span className="avatar" aria-hidden="true">{initials(name)}</span>; }

/** The mark: a shield (Rokkhok means protector) over a river, with the sun above it. */
export function Mark() {
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true" focusable="false">
      <path d="M20 2.5 34.5 7v12.2c0 8.7-5.8 15-14.5 18.3C11.3 34.2 5.5 27.9 5.5 19.2V7Z" fill="#0b726e" />
      <circle cx="20" cy="14" r="4.6" fill="#fbb93b" />
      <path d="M8.2 23.5c4-3 7.8-3 11.8 0s7.8 3 11.8 0" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
      <path d="M12.5 29.3c2.6-1.9 5-1.9 7.5 0s4.9 1.9 7.5 0" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}
/** River channels, the pattern behind dark teal panels. */
export function River() {
  return (
    <svg className="river" viewBox="0 0 800 300" preserveAspectRatio="xMaxYMin slice" aria-hidden="true" focusable="false">
      <g fill="none" strokeLinecap="round">
        <path d="M430-20C520 60 470 130 580 170S760 230 830 320" stroke="#0b726e" strokeWidth="54" opacity=".55" />
        <path d="M640-20c10 70-70 110-40 170s120 60 220 70" stroke="#0b726e" strokeWidth="30" opacity=".5" />
        <path d="M560 172c-40 50-20 90-60 150" stroke="#0b726e" strokeWidth="22" opacity=".5" />
        <path d="M430-20C520 60 470 130 580 170S760 230 830 320" stroke="#3fa49c" strokeWidth="1.5" opacity=".7" />
        <path d="M640-20c10 70-70 110-40 170s120 60 220 70" stroke="#3fa49c" strokeWidth="1.2" opacity=".6" />
      </g>
      <circle cx="722" cy="62" r="20" fill="#fbb93b" />
    </svg>
  );
}
