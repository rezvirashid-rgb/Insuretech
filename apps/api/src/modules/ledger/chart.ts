import type { AccountType } from '@rokkhok/kernel';

/** Chart of accounts for the core. Illustrative: the appointed accountant maps it to the statutory format. */
export const ACCOUNTS = {
  CASH: '1000', PREMIUM_RECEIVABLE: '1100', VAT_PAYABLE: '2100', STAMP_PAYABLE: '2110', COMMISSION_PAYABLE: '2200', CLAIMS_PAYABLE: '2300', REFUNDS_PAYABLE: '2310', CLAIMS_RESERVE: '2320',
  PREMIUM: '4000', POLICY_FEES: '4050', CLAIMS_INCURRED: '5000', COMMISSION_EXPENSE: '5100',
  // Release 3: month close, reinsurance, bank and journals (ADR-019, ADR-020)
  DEFERRED_COMMISSION: '1200', RI_UNEARNED: '1300', RI_CLAIMS: '1310', RI_UNREPORTED: '1315', RI_RECOVERABLE: '1320',
  UNREPORTED_CLAIMS: '2330', UNEARNED_PREMIUM: '2400', RI_DEFERRED_COMMISSION: '2410', RI_PAYABLE: '2500', ACCRUED_COSTS: '2600', BANK_UNMATCHED: '2900', CAPITAL: '3000', RETAINED: '3900',
  UNEARNED_CHANGE: '4010', CEDED_PREMIUM: '4100', CEDED_UNEARNED_CHANGE: '4110', RI_COMMISSION: '4200', RI_COMMISSION_CHANGE: '4210',
  UNREPORTED_CHANGE: '5010', DEFERRED_COMMISSION_CHANGE: '5110', RI_CLAIMS_SHARE: '5200', RI_UNREPORTED_CHANGE: '5210', BANK_CHARGES: '5300', SALARIES: '5310', RENT_OFFICE: '5320', OTHER_COSTS: '5390',
} as const;

export const CHART: { code: string; name: string; nameBn: string; type: AccountType }[] = [
  { code: ACCOUNTS.CASH, name: 'Cash at bank and mobile wallets', nameBn: 'ব্যাংক ও মোবাইল ওয়ালেটে নগদ', type: 'ASSET' },
  { code: ACCOUNTS.PREMIUM_RECEIVABLE, name: 'Premium instalments not yet received', nameBn: 'বকেয়া প্রিমিয়াম কিস্তি', type: 'ASSET' },
  { code: ACCOUNTS.VAT_PAYABLE, name: 'VAT payable to the government', nameBn: 'সরকারকে প্রদেয় ভ্যাট', type: 'LIABILITY' },
  { code: ACCOUNTS.STAMP_PAYABLE, name: 'Stamp duty payable', nameBn: 'প্রদেয় স্ট্যাম্প শুল্ক', type: 'LIABILITY' },
  { code: ACCOUNTS.COMMISSION_PAYABLE, name: 'Commission payable', nameBn: 'প্রদেয় কমিশন', type: 'LIABILITY' },
  { code: ACCOUNTS.CLAIMS_PAYABLE, name: 'Approved claims payable', nameBn: 'অনুমোদিত প্রদেয় দাবি', type: 'LIABILITY' },
  { code: ACCOUNTS.REFUNDS_PAYABLE, name: 'Premium refunds payable', nameBn: 'প্রদেয় প্রিমিয়াম ফেরত', type: 'LIABILITY' },
  { code: ACCOUNTS.CLAIMS_RESERVE, name: 'Reserve for reported claims', nameBn: 'জানানো দাবির সঞ্চিতি', type: 'LIABILITY' },
  { code: ACCOUNTS.PREMIUM, name: 'Gross written premium (net of VAT)', nameBn: 'মোট লিখিত প্রিমিয়াম (ভ্যাট ছাড়া)', type: 'INCOME' },
  { code: ACCOUNTS.POLICY_FEES, name: 'Policy fees', nameBn: 'পলিসি ফি', type: 'INCOME' },
  { code: ACCOUNTS.CLAIMS_INCURRED, name: 'Claims incurred', nameBn: 'সংঘটিত দাবি', type: 'EXPENSE' },
  { code: ACCOUNTS.COMMISSION_EXPENSE, name: 'Commission expense', nameBn: 'কমিশন ব্যয়', type: 'EXPENSE' },
  { code: ACCOUNTS.DEFERRED_COMMISSION, name: 'Commission paid for cover still to come', nameBn: 'ভবিষ্যৎ কভারের জন্য বিলম্বিত কমিশন', type: 'ASSET' },
  { code: ACCOUNTS.RI_UNEARNED, name: 'Reinsurers’ share of unearned premium', nameBn: 'অনর্জিত প্রিমিয়ামে পুনর্বিমাকারীর অংশ', type: 'ASSET' },
  { code: ACCOUNTS.RI_CLAIMS, name: 'Reinsurers’ share of open claims', nameBn: 'চলমান দাবিতে পুনর্বিমাকারীর অংশ', type: 'ASSET' },
  { code: ACCOUNTS.RI_UNREPORTED, name: 'Reinsurers’ share of claims not yet reported', nameBn: 'অজানা দাবিতে পুনর্বিমাকারীর অংশ', type: 'ASSET' },
  { code: ACCOUNTS.RI_RECOVERABLE, name: 'Due from reinsurers for claims we paid', nameBn: 'পরিশোধিত দাবির জন্য পুনর্বিমাকারীর কাছে পাওনা', type: 'ASSET' },
  { code: ACCOUNTS.UNREPORTED_CLAIMS, name: 'Reserve for claims not yet reported', nameBn: 'এখনো না জানানো দাবির সঞ্চিতি', type: 'LIABILITY' },
  { code: ACCOUNTS.UNEARNED_PREMIUM, name: 'Unearned premium', nameBn: 'অনর্জিত প্রিমিয়াম', type: 'LIABILITY' },
  { code: ACCOUNTS.RI_DEFERRED_COMMISSION, name: 'Reinsurance commission for cover still to come', nameBn: 'বিলম্বিত পুনর্বিমা কমিশন', type: 'LIABILITY' },
  { code: ACCOUNTS.RI_PAYABLE, name: 'Premium payable to reinsurers', nameBn: 'পুনর্বিমাকারীকে প্রদেয় প্রিমিয়াম', type: 'LIABILITY' },
  { code: ACCOUNTS.ACCRUED_COSTS, name: 'Costs not yet paid', nameBn: 'অপরিশোধিত ব্যয়', type: 'LIABILITY' },
  { code: ACCOUNTS.BANK_UNMATCHED, name: 'Bank items still being checked', nameBn: 'যাচাই চলছে এমন ব্যাংক লেনদেন', type: 'LIABILITY' },
  { code: ACCOUNTS.CAPITAL, name: 'Share capital', nameBn: 'শেয়ার মূলধন', type: 'EQUITY' },
  { code: ACCOUNTS.RETAINED, name: 'Result kept from earlier years', nameBn: 'পূর্ববর্তী বছরের সঞ্চিত ফলাফল', type: 'EQUITY' },
  { code: ACCOUNTS.UNEARNED_CHANGE, name: 'Change in unearned premium', nameBn: 'অনর্জিত প্রিমিয়ামের পরিবর্তন', type: 'INCOME' },
  { code: ACCOUNTS.CEDED_PREMIUM, name: 'Premium passed to reinsurers', nameBn: 'পুনর্বিমাকারীকে দেওয়া প্রিমিয়াম', type: 'INCOME' },
  { code: ACCOUNTS.CEDED_UNEARNED_CHANGE, name: 'Change in reinsurers’ share of unearned premium', nameBn: 'অনর্জিত প্রিমিয়ামে পুনর্বিমা অংশের পরিবর্তন', type: 'INCOME' },
  { code: ACCOUNTS.RI_COMMISSION, name: 'Commission from reinsurers', nameBn: 'পুনর্বিমাকারীর কমিশন', type: 'INCOME' },
  { code: ACCOUNTS.RI_COMMISSION_CHANGE, name: 'Change in deferred reinsurance commission', nameBn: 'বিলম্বিত পুনর্বিমা কমিশনের পরিবর্তন', type: 'INCOME' },
  { code: ACCOUNTS.UNREPORTED_CHANGE, name: 'Change in claims not yet reported', nameBn: 'অজানা দাবির পরিবর্তন', type: 'EXPENSE' },
  { code: ACCOUNTS.DEFERRED_COMMISSION_CHANGE, name: 'Change in deferred commission', nameBn: 'বিলম্বিত কমিশনের পরিবর্তন', type: 'EXPENSE' },
  { code: ACCOUNTS.RI_CLAIMS_SHARE, name: 'Reinsurers’ share of claims', nameBn: 'দাবিতে পুনর্বিমাকারীর অংশ', type: 'EXPENSE' },
  { code: ACCOUNTS.RI_UNREPORTED_CHANGE, name: 'Change in reinsurers’ share of claims not yet reported', nameBn: 'অজানা দাবিতে পুনর্বিমা অংশের পরিবর্তন', type: 'EXPENSE' },
  { code: ACCOUNTS.BANK_CHARGES, name: 'Bank and wallet charges', nameBn: 'ব্যাংক ও ওয়ালেট চার্জ', type: 'EXPENSE' },
  { code: ACCOUNTS.SALARIES, name: 'Salaries', nameBn: 'বেতন', type: 'EXPENSE' },
  { code: ACCOUNTS.RENT_OFFICE, name: 'Rent and office', nameBn: 'ভাড়া ও অফিস', type: 'EXPENSE' },
  { code: ACCOUNTS.OTHER_COSTS, name: 'Other running costs', nameBn: 'অন্যান্য পরিচালন ব্যয়', type: 'EXPENSE' },
];

/** Whose money it is. Life policyholder money and Takaful participant money are never mixed with the rest. */
export const fundFor = (line: string, takaful: boolean) => (takaful ? 'TAKAFUL_PARTICIPANT' : line === 'LIFE' ? 'LIFE_POLICYHOLDER' : 'NON_LIFE');
