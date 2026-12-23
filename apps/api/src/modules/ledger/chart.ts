import type { AccountType } from '@rokkhok/kernel';

/** Chart of accounts for the core. Illustrative: the appointed accountant maps it to the statutory format. */
export const ACCOUNTS = {
  CASH: '1000', PREMIUM_RECEIVABLE: '1100', VAT_PAYABLE: '2100', STAMP_PAYABLE: '2110', COMMISSION_PAYABLE: '2200', CLAIMS_PAYABLE: '2300', REFUNDS_PAYABLE: '2310', CLAIMS_RESERVE: '2320',
  PREMIUM: '4000', POLICY_FEES: '4050', CLAIMS_INCURRED: '5000', COMMISSION_EXPENSE: '5100',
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
];

/** Whose money it is. Life policyholder money and Takaful participant money are never mixed with the rest. */
export const fundFor = (line: string, takaful: boolean) => (takaful ? 'TAKAFUL_PARTICIPANT' : line === 'LIFE' ? 'LIFE_POLICYHOLDER' : 'NON_LIFE');
