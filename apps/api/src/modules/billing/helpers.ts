import { NotFoundException } from '@nestjs/common';
import type { Policy, Prisma } from '@prisma/client';
import type { PremiumSplit } from '@rokkhok/kernel';
import type { Tx } from '../../platform/prisma/prisma.service';

const n = (v: bigint | number) => Number(v);
type Row = Prisma.ObligationGetPayload<object>;
export const splitOf = (o: Pick<Row, 'netPaisa' | 'vatPaisa' | 'stampPaisa' | 'feePaisa' | 'totalPaisa'>): PremiumSplit => ({ net: n(o.netPaisa), vat: n(o.vatPaisa), stamp: n(o.stampPaisa), fee: n(o.feePaisa), total: n(o.totalPaisa) });
export const splitData = (s: PremiumSplit) => ({ netPaisa: BigInt(s.net), vatPaisa: BigInt(s.vat), stampPaisa: BigInt(s.stamp), feePaisa: BigInt(s.fee), totalPaisa: BigInt(s.total) });
export const dhakaDate = (d: Date) => new Date(d.getTime() + 6 * 3600000).toISOString().slice(0, 10);
export const taka = (paisa: number) => `Tk ${(paisa / 100).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

/** One lock per policy. Payments, changes, claims approval and the daily job all take it first, so they never overlap. */
export async function lockPolicy(tx: Tx, id: string): Promise<Policy> {
  await tx.$queryRaw`SELECT id FROM policy WHERE id = ${id}::uuid FOR UPDATE`;
  const p = await tx.policy.findUnique({ where: { id } });
  if (!p) throw new NotFoundException('Policy not found');
  return p;
}
