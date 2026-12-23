import type { BankReading } from './bank-line';
import type { CheckedLine } from './prices';
import type { ReserveAdvice } from './reserve';

/** Put in front of the usual instructions, so the second look is really a second look. */
export const SECOND_LOOK = `You are the second checker. Someone else has already done this work and may have made a mistake; you are not told what they answered. Work it out again from the start and be strict.\n\n`;
export const CHALLENGE_PROMPT = 'challenge-v1';
export interface Challenged { verdict: 'AGREE' | 'DISAGREE' | 'UNSURE'; differences: { what: string; first: string; second: string }[] }

const judge = (differences: Challenged['differences'], unsure: boolean): Challenged => ({ verdict: differences.length ? 'DISAGREE' : unsure ? 'UNSURE' : 'AGREE', differences });

/** Compares two answers with fixed rules. A second look that is itself unsure is not a disagreement. */
export function comparePrices(first: CheckedLine[], second: CheckedLine[]): Challenged {
  const differences: Challenged['differences'] = []; let unsure = false;
  for (const a of first) {
    const b = second.find((x) => x.lineId === a.lineId); if (!b) continue;
    if (b.verdict === 'UNSURE') { unsure ||= a.verdict !== 'UNSURE'; continue; }
    if (a.verdict !== b.verdict || a.proposedPaisa !== b.proposedPaisa) differences.push({ what: a.description, first: `${a.verdict} ${a.proposedPaisa / 100}`, second: `${b.verdict} ${b.proposedPaisa / 100}` });
  }
  return judge(differences, unsure);
}
export function compareBank(a: BankReading, b: BankReading): Challenged {
  const say = (r: BankReading) => (r.verdict === 'MATCH' ? `MATCH ${r.entryIds.length}` : r.verdict), same = a.verdict === b.verdict && [...a.entryIds].sort().join() === [...b.entryIds].sort().join();
  return judge(same || b.verdict === 'UNCLEAR' ? [] : [{ what: 'Bank line', first: say(a), second: say(b) }], !same);
}
/** Two careful people may differ a little about an estimate; more than a fifth needs a look. */
export function compareReserve(a: ReserveAdvice, b: ReserveAdvice): Challenged {
  const big = Math.max(a.suggestedPaisa, b.suggestedPaisa), far = big > 0 && Math.abs(a.suggestedPaisa - b.suggestedPaisa) * 5 > big, show = (r: ReserveAdvice) => `${r.suggestedPaisa / 100} (${r.signs.map((s) => s.sign).join(', ') || 'no signs'})`;
  return judge(far ? [{ what: 'Suggested reserve', first: show(a), second: show(b) }] : [], false);
}
