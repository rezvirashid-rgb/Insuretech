# ADR-012: A double-entry ledger inside Postgres, with funds

Status: Accepted (core release 1). Follows ADR-003 (integer paisa).

## Context
The POC had payments and payouts but no books. Life policyholder money and Takaful participant money must never mix with the rest, and that is hard to add later.

## Decision
- One ledger per insurer: `ledger_entry` and `ledger_line`, numbered without gaps. The entry is written in the **same transaction** as the event that caused it.
- Every line carries a `fund`. Entries must balance **within each fund**, not only in total.
- Balance is checked in the kernel, at commit by a database trigger, and by the trial balance.
- Entries are never edited. Mistakes and free-look cancellations are corrected with a mirror entry that points to the original. Lines cannot be added to an entry after its transaction ends.
- The trial balance also compares the books with daily operations: cash, claims payable and commission payable.
- Only `LedgerService` posts, and agents have no tool that reaches it.
- **Seals (glass insurer).** A seal is a hash over all entries since the last seal, chained to it. Finished days are sealed automatically. The public page shows hashes and counts only. `scripts/verify-books.cjs` repeats the check from an export without our server.

## Business change
Commission is now calculated on the **net premium**, not on the premium including VAT. On the test policy: Tk 1,245 instead of Tk 1,431.75. Confirm the legal base with counsel.

## What this does not do yet
- Premium counts as income on receipt. Earned premium, reserves and reinsurance are R3.
- The chart of accounts is illustrative. The appointed accountant must map it to the statutory format.
- Paying out commission has no entry, because the POC has no commission payment step.
- **A seal does not prove that every real transaction was entered.** Bank reconciliation does that. Someone with full database power could also rebuild the whole chain, so an outsider must save a hash now and then. The public page and the script both accept a saved hash.
