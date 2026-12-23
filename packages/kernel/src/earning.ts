import type { Paisa } from '@rokkhok/shared';
import { allocate, proRata } from './money';

/** Premium added to (or taken from) a policy on a date. Negative for premium given back. */
export interface PremiumLayer { amount: Paisa; from: Date }
export interface Cover { startsAt: Date; endsAt: Date; /** Lapsed, cancelled or expired: there is no cover left to earn. */ ended: boolean }

/** Applies a non-negative calculation to an amount of either sign, so a reversal mirrors the original exactly. */
const signed = (v: Paisa, f: (abs: Paisa) => Paisa): Paisa => (v < 0 ? -f(-v) || 0 : f(v));

/**
 * The part of the written premium that pays for cover still to come (ADR-019). Each layer is earned evenly from the
 * later of its own date and the start of cover. Earned is always written minus this figure, so the two can never drift apart.
 */
export function unearned(layers: PremiumLayer[], cover: Cover, at: Date): Paisa {
  if (cover.ended || at >= cover.endsAt) return 0;
  return layers.reduce((sum, l) => {
    const from = l.from > cover.startsAt ? l.from : cover.startsAt;
    return from >= cover.endsAt ? sum : sum + signed(l.amount, (a) => proRata(a, from, cover.endsAt, at).unused);
  }, 0);
}

/**
 * Commission is spread like the premium it was paid on. `base` is the premium that has earned commission so far;
 * with instalments that is only what the customer has paid, so nothing is deferred once that part has been used up.
 */
export function deferredCommission(o: { commission: Paisa; base: Paisa; earned: Paisa }): Paisa {
  if (o.commission <= 0 || o.base <= 0) return 0;
  const used = Math.min(o.base, Math.max(0, o.earned));
  return allocate(o.commission, [o.base - used, used])[0];
}
