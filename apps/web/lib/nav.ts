import { Banknote, Phone, Bot, Building2, ChartColumn, Clapperboard, CloudRain, ClipboardCheck, FileCheck2, FileText, FlaskConical, Gauge, HandCoins, HeartHandshake, IdCard, Inbox, Landmark, LockKeyhole, MessageSquareWarning, MoonStar, PiggyBank, Percent, Plug, RefreshCw, Scale, ScrollText, ShieldCheck, ShoppingBag, SlidersHorizontal, Tags, Umbrella, Waves, Stethoscope, Store, Users, WalletCards, Wrench, type LucideIcon } from 'lucide-react';

export interface NavItem { en: string; bn: string; icon: LucideIcon; href?: string; roles?: string[] }
export interface NavGroup { en: string; bn: string; items: NavItem[] }
const i = (en: string, bn: string, icon: LucideIcon, href?: string, roles?: string[]): NavItem => ({ en, bn, icon, href, roles });
/** Who may read these pages: the same lists as the API, so nobody is sent to a page that refuses them. */
const BOOKS = ['FINANCE_MAKER', 'FINANCE_CHECKER', 'EXECUTIVE', 'COMPLIANCE', 'INSURER_ADMIN'], RULES = ['PRODUCT_MANAGER', 'INSURER_ADMIN', 'HEAD_OF_UNDERWRITING', 'UNDERWRITER', 'COMPLIANCE', 'EXECUTIVE'], STRESS = ['EXECUTIVE', 'HEAD_OF_UNDERWRITING', 'PRODUCT_MANAGER', 'FINANCE_MAKER', 'FINANCE_CHECKER', 'INSURER_ADMIN'];

const CLIMATE = ['INSURER_ADMIN', 'PRODUCT_MANAGER', 'UNDERWRITER', 'HEAD_OF_UNDERWRITING', 'CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'FINANCE_MAKER', 'FINANCE_CHECKER', 'COMPLIANCE', 'EXECUTIVE'];
/** What each portal offers. Items without a link are planned; they appear on the portal home only. */
export const NAV: Record<string, NavGroup[]> = {
  customer: [{ en: '', bn: '', items: [
    i('My policies', 'আমার পলিসি', ShieldCheck, '/policies'), i('Buy insurance', 'বীমা কিনুন', ShoppingBag, '/shop'), i('Claims', 'দাবি', HeartHandshake, '/claims'), i('My wallet', 'আমার ওয়ালেট', WalletCards, '/wallet'), i('Complaints', 'অভিযোগ', MessageSquareWarning, '/claims'), i('Family & nominees', 'পরিবার ও নমিনি', Users),
  ] }],
  insurer: [
    { en: 'Daily work', bn: 'দৈনিক কাজ', items: [i('Dashboard', 'ড্যাশবোর্ড', Gauge, '/portal/dashboard', ['EXECUTIVE', 'INSURER_ADMIN', 'COMPLIANCE']), i('Night run', 'রাতের কাজ', MoonStar, '/portal/night', BOOKS), i('Claims', 'দাবি', HeartHandshake, '/portal/claims'), i('Climate', 'জলবায়ু', CloudRain, '/portal/climate', CLIMATE), i('Underwriting', 'আন্ডাররাইটিং', ClipboardCheck, '/portal/underwriting'), i('Phone line', 'ফোন লাইন', Phone, '/portal/phone', ['CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'INSURER_ADMIN', 'COMPLIANCE']), i('Staff inbox', 'কর্মী ইনবক্স', Inbox, '/portal/inbox'), i('Complaints & fraud', 'অভিযোগ ও জালিয়াতি', MessageSquareWarning, '/portal/complaints'), i('Renewals', 'নবায়ন', RefreshCw, '/portal/renewals'), i('Policies', 'পলিসি', ShieldCheck)] },
    { en: 'Money', bn: 'অর্থ', items: [i('Billing & refunds', 'বিল ও ফেরত', Banknote, '/portal/billing'), i('Payouts', 'টাকা পাঠানো', HandCoins, '/portal/payouts', ['FINANCE_MAKER', 'FINANCE_CHECKER', 'COMPLIANCE', 'EXECUTIVE']), i('Bank', 'ব্যাংক', PiggyBank, '/portal/bank', BOOKS), i('Month close', 'মাস সমাপনী', LockKeyhole, '/portal/close', BOOKS), i('Accounts', 'হিসাব বিবরণী', ChartColumn, '/portal/accounts', BOOKS), i('Reinsurance', 'পুনর্বিমা', Umbrella, '/portal/reinsurance', BOOKS), i('Ledger', 'খতিয়ান', ScrollText, '/portal/ledger', BOOKS), i('Finance', 'ফিন্যান্স', Landmark, '/portal/claims')] },
    { en: 'Set-up and control', bn: 'সেটআপ ও নিয়ন্ত্রণ', items: [i('Products', 'পণ্য', FlaskConical, '/portal/products', RULES), i('Test a price', 'দাম পরীক্ষা', Tags, '/portal/replay', RULES), i('Stress test', 'দুর্যোগ পরীক্ষা', Waves, '/portal/stress', STRESS), i('Returns & checks', 'রিটার্ন ও যাচাই', FileCheck2, '/portal/returns', BOOKS), i('Approval limits', 'অনুমোদনের সীমা', SlidersHorizontal, '/portal/authority'), i('AI staff', 'এআই কর্মী', Bot, '/portal/agents'), i('Core sync', 'কোর সিঙ্ক', Plug, '/portal/legacy')] },
  ],
  agent: [{ en: 'Sales', bn: 'বিক্রয়', items: [i('Assisted sales', 'সহায়তায় বিক্রয়', Store, '/portal/distribution'), i('Commissions', 'কমিশন', Percent, '/portal/distribution')] }],
  partner: [{ en: 'Cases', bn: 'কেস', items: [i('Eligibility', 'যোগ্যতা যাচাই', IdCard, '/portal/hospital'), i('Pre-authorisation', 'পূর্ব অনুমোদন', Stethoscope, '/portal/hospital'), i('Estimates', 'এস্টিমেট', Wrench, '/portal/partner'), i('Surveys', 'সার্ভে', FileCheck2, '/portal/partner'), i('Claims', 'দাবি', HeartHandshake)] }],
  corporate: [{ en: 'Company cover', bn: 'কোম্পানির কভার', items: [i('Group policy', 'গ্রুপ পলিসি', Building2, '/portal/group'), i('Families and floods', 'পরিবার ও বন্যা', CloudRain, '/portal/families'), i('Employees', 'কর্মচারী', Users, '/portal/group'), i('E-cards', 'ই-কার্ড', IdCard)] }],
  regulator: [{ en: 'Oversight', bn: 'তদারকি', items: [i('Market statistics', 'বাজার পরিসংখ্যান', ChartColumn, '/portal/regulator'), i('Book check', 'হিসাব যাচাই', Scale, '/books/ALPHA')] }],
  admin: [{ en: 'Platform', bn: 'প্ল্যাটফর্ম', items: [i('Demo Director', 'ডেমো পরিচালক', Clapperboard, '/portal/demo'), i('Tenants', 'টেন্যান্ট', Building2), i('Partners', 'পার্টনার', HandCoins), i('Adapters', 'অ্যাডাপ্টার', Plug), i('Audit', 'অডিট', FileText)] }],
};

const mayOpen = (roles: string[]) => (x: NavItem) => !x.roles || x.roles.some((r) => roles.includes(r));
/** Everything on the portal home, planned items included. */
export const homeOf = (portal: string, roles: string[]): NavGroup[] => (NAV[portal] ?? []).map((g) => ({ ...g, items: g.items.filter(mayOpen(roles)) })).filter((g) => g.items.length > 0);
/** The menu beside every page: linked items only, one per page. */
export function menuOf(portal: string, roles: string[]): NavGroup[] {
  const seen = new Set<string>();
  return homeOf(portal, roles).map((g) => ({ ...g, items: g.items.filter((x) => x.href && !seen.has(x.href) && seen.add(x.href)) })).filter((g) => g.items.length > 0);
}
