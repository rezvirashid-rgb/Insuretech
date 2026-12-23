import { startOf } from '@rokkhok/kernel';

export interface BankRow { lineNo: number; bookedAt: Date; day: string; reference: string; description: string; amountPaisa: number }

/** One CSV row, with quoted cells. */
export function cells(line: string): string[] {
  const out: string[] = []; let cur = '', quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false; else cur += c; }
    else if (c === '"') quoted = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

/** "1,234.50" taka to paisa without ever passing through a decimal number. */
export function takaToPaisa(s: string): number | null {
  const m = /^([+-]?)(\d{1,12})(?:\.(\d{1,2}))?$/.exec(s.replace(/,/g, ''));
  if (!m) return null;
  const v = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0'));
  return m[1] === '-' ? -v : v;
}

/** Reads date,reference,description,amount. Refuses the whole file on the first unclear row: half a statement is worse than none. */
export function parseStatement(csv: string): { rows: BankRow[] } | { error: string } {
  const lines = csv.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { error: 'The file has no lines' };
  if (lines.length > 5001) return { error: 'At most 5,000 lines in one file' };
  if (cells(lines[0]).map((c) => c.toLowerCase()).join(',') !== 'date,reference,description,amount') return { error: 'The first row must be: date,reference,description,amount' };
  const rows: BankRow[] = [];
  for (const [i, l] of lines.slice(1).entries()) {
    const c = cells(l), no = i + 2;
    if (c.length !== 4) return { error: `Row ${no} has ${c.length} cells instead of 4` };
    const [day, reference, description, amount] = c, paisa = takaToPaisa(amount);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || Number.isNaN(Date.parse(day))) return { error: `Row ${no}: the date must look like 2026-01-31` };
    if (paisa === null || paisa === 0) return { error: `Row ${no}: the amount is not a taka amount` };
    rows.push({ lineNo: i + 1, bookedAt: startOf(day), day, reference: reference.slice(0, 120), description: description.slice(0, 300), amountPaisa: paisa });
  }
  return { rows };
}
