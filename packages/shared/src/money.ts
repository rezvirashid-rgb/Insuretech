/** Money is stored as integer paisa (1 BDT = 100 paisa). Never use floats for amounts. */
export type Paisa = number;

export function toPaisa(taka: number | string): Paisa {
  const s = typeof taka === 'number' ? taka.toFixed(2) : taka.trim();
  if (!/^-?\d+(\.\d{1,2})?$/.test(s)) throw new Error(`Invalid taka amount: ${taka}`);
  const neg = s.startsWith('-');
  const [whole, frac = ''] = s.replace('-', '').split('.');
  const p = Number(whole) * 100 + Number(frac.padEnd(2, '0'));
  if (!Number.isSafeInteger(p)) throw new Error('Amount out of range');
  return neg ? -p : p;
}

export function addPaisa(...values: Paisa[]): Paisa {
  return values.reduce((a, b) => {
    assertPaisa(a); assertPaisa(b);
    return a + b;
  }, 0);
}

export function assertPaisa(v: number): asserts v is Paisa {
  if (!Number.isSafeInteger(v)) throw new Error(`Not an integer paisa amount: ${v}`);
}

/** Multiply by a rate (e.g. 0.15 for 15% VAT) with explicit rounding. */
export function mulRate(amount: Paisa, rate: number, mode: 'half-up' | 'floor' | 'ceil' = 'half-up'): Paisa {
  assertPaisa(amount);
  const raw = amount * rate;
  if (mode === 'floor') return Math.floor(raw);
  if (mode === 'ceil') return Math.ceil(raw);
  return Math.sign(raw) * Math.round(Math.abs(raw));
}

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
export function formatTaka(p: Paisa, locale: 'en' | 'bn' = 'en'): string {
  assertPaisa(p);
  const neg = p < 0;
  const abs = Math.abs(p);
  const whole = Math.floor(abs / 100).toString();
  const frac = (abs % 100).toString().padStart(2, '0');
  // South Asian grouping: last 3 digits, then groups of 2
  const grouped = whole.length > 3
    ? whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + whole.slice(-3)
    : whole;
  let out = `${neg ? '-' : ''}৳${grouped}.${frac}`;
  if (locale === 'bn') out = out.replace(/\d/g, (d) => BN_DIGITS[Number(d)]);
  return out;
}
