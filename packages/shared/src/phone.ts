/** Normalises Bangladeshi mobile numbers to E.164 (+8801XXXXXXXXX). Returns null if invalid. */
export function normalizeBdMobile(input: string): string | null {
  const digits = input.replace(/[\s()-]/g, '');
  const m = digits.match(/^(?:\+?880|0)?(1[3-9]\d{8})$/);
  return m ? `+880${m[1]}` : null;
}
