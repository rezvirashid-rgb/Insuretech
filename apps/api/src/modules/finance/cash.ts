import { ConflictException } from '@nestjs/common';
import type { Tx } from '../../platform/prisma/prisma.service';
import { ACCOUNTS as A } from '../ledger/chart';

/** A ledger entry that moved cash, with the reference our payment provider knows it by. */
export interface CashEntry { id: string; seq: number; at: Date; kind: string; description: string; amountPaisa: number; reference: string | null; provider: string | null; policyNumber: string | null; matched: boolean }

/** Cash entries: all of them, or exactly the ones asked for (each must exist and still be free). */
export async function cashEntries(tx: Tx, ids?: string[], openOnly = false): Promise<CashEntry[]> {
  if (ids && !ids.length) return [];
  const rows = await tx.$queryRaw<(Omit<CashEntry, 'amountPaisa'> & { amount: bigint })[]>`
    SELECT e.id, e.seq, e.entry_date AS at, e.kind, e.description, c.amount, p.number AS "policyNumber", coalesce(pay.provider, pt.provider) AS provider,
      coalesce(pay.provider_ref, o.provider_ref, d.provider_ref, r.provider_ref, h.provider_ref) AS reference, (m.id IS NOT NULL) AS matched
    FROM ledger_entry e
    JOIN (SELECT entry_id, sum(debit_paisa - credit_paisa)::bigint AS amount FROM ledger_line WHERE account_code = ${A.CASH} GROUP BY entry_id HAVING sum(debit_paisa - credit_paisa) <> 0) c ON c.entry_id = e.id
    LEFT JOIN ledger_entry src ON src.id = e.reverses_entry_id
    LEFT JOIN payment pay ON pay.id = coalesce(src.source_id, e.source_id) AND coalesce(src.source_type, e.source_type) = 'payment'
    LEFT JOIN obligation o ON o.id = e.source_id AND e.source_type = 'obligation'
    LEFT JOIN disbursement d ON d.id = e.source_id AND e.source_type = 'disbursement'
    LEFT JOIN reinsurer_statement r ON r.id = e.source_id AND e.source_type = 'reinsurer_statement'
    LEFT JOIN climate_help h ON h.id = e.source_id AND e.source_type = 'climate_help'
    LEFT JOIN reward_claim rw ON rw.id = e.source_id AND e.source_type = 'reward_claim'
    LEFT JOIN payout_try pt ON pt.reference = coalesce(o.provider_ref, d.provider_ref, h.provider_ref, rw.provider_ref)
    LEFT JOIN policy p ON p.id = e.policy_id
    LEFT JOIN bank_match m ON m.ledger_entry_id = e.id
    WHERE (${ids === undefined} OR e.id = ANY(${ids ?? []}::uuid[])) AND (NOT ${openOnly} OR m.id IS NULL) ORDER BY e.seq`;
  const out = rows.map(({ amount, ...r }) => ({ ...r, amountPaisa: Number(amount) }));
  if (ids && out.length !== new Set(ids).size) throw new ConflictException('One of these entries does not exist or moved no cash');
  if (ids && out.some((e) => e.matched)) throw new ConflictException('One of these entries is already matched to a bank line');
  return out;
}
