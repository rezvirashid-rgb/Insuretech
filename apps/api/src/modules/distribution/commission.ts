import { settingAt } from '../ledger/settings';
import type { Tx } from '../../platform/prisma/prisma.service';

/** Commission in basis points on a base, rounded down to the paisa. Pure so it can be unit-tested. */
export const commissionAmount = (basePaisa: number, bps: number) => Math.floor((basePaisa * bps) / 10000);

export interface RuleView { allowed: boolean; firstYearBps: number; renewalBps: number; reason: string | null }

/** Looks up the configured rule for a line and intermediary type (regulation as configuration). */
export async function ruleFor(tx: Tx, tenantId: string, line: string, type: string): Promise<RuleView | null> {
  const r = await tx.commissionRule.findUnique({ where: { tenantId_line_intermediaryType: { tenantId, line, intermediaryType: type } } });
  return r ? { allowed: r.allowed, firstYearBps: r.firstYearBps, renewalBps: r.renewalBps, reason: r.reason } : null;
}

/** Accrues commission on the net premium (never on VAT or stamp duty) when a payment is captured. Blocked combinations (e.g. an individual non-life agent) accrue nothing. */
export async function accrueCommission(tx: Tx, pol: { id: string; tenantId: string; line: string; intermediaryId: string | null; renewalOfId: string | null }, pay: { id: string }, netPaisa: number, now: Date) {
  if (!pol.intermediaryId) return null;
  // One switch for all non-life commission, in case the regulator ends it (licensing question 23).
  if (pol.line !== 'LIFE' && (await settingAt(tx, pol.tenantId, 'NON_LIFE_COMMISSION', now))?.value.allowed === false) return null;
  const inter = await tx.intermediary.findUnique({ where: { id: pol.intermediaryId } });
  if (!inter || inter.status !== 'ACTIVE') return null;
  const rule = await ruleFor(tx, pol.tenantId, pol.line, inter.type);
  if (!rule || !rule.allowed) return null;
  if (await tx.commissionAccrual.findFirst({ where: { paymentId: pay.id, kind: 'COMMISSION' } })) return null;
  const bps = pol.renewalOfId ? rule.renewalBps : rule.firstYearBps;
  const base = netPaisa;
  return tx.commissionAccrual.create({ data: { tenantId: pol.tenantId, intermediaryId: inter.id, policyId: pol.id, paymentId: pay.id, kind: 'COMMISSION', basePaisa: BigInt(base), rateBps: bps, amountPaisa: BigInt(commissionAmount(base, bps)), note: pol.renewalOfId ? 'Renewal commission' : 'First-year commission' } });
}

/** Reverses what was accrued on a policy (free-look cancellation). */
export async function clawbackCommission(tx: Tx, pol: { id: string; tenantId: string }, pay: { id: string }) {
  const rows = await tx.commissionAccrual.findMany({ where: { policyId: pol.id, paymentId: pay.id } });
  const net = rows.reduce((s, r) => s + Number(r.amountPaisa), 0);
  if (!rows.length || net <= 0) return null;
  const first = rows[0];
  return tx.commissionAccrual.create({ data: { tenantId: pol.tenantId, intermediaryId: first.intermediaryId, policyId: pol.id, paymentId: pay.id, kind: 'CLAWBACK', basePaisa: first.basePaisa, rateBps: first.rateBps, amountPaisa: BigInt(-net), note: 'Clawback: free-look cancellation' } });
}
