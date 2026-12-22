# ADR-011: Policies are chains of versions

Status: Accepted (core release 1). Extends the single `policy` row of the POC.

## Context
The POC changed a policy in place and deleted old nominees. After a dispute nobody could prove what the policy said on the day of the loss.

## Decision
- Every change to an issued policy writes a complete snapshot to `policy_version` with two dates: **effective from** (when it applies) and **recorded at** (when we knew). Both use the business clock.
- `versionAt` in `packages/kernel` answers "as of date X, as known on date Y": of the versions already recorded and already effective, the highest version number wins. A backdated change must therefore carry later changes forward.
- `policy` stays as the current view, so existing screens did not change. Nothing decides money from it when a loss date is known: a death claim is filed by, and paid to, the nominees **on the date of death**.
- Rows are append-only: a trigger blocks edits even for the database owner, and the app role has no such right at all.
- Each version stores the premium split, fund, yearly cohort and risk location, so R3 finance and R4 climate work need no history rebuild.

## Consequences
- Any policy can be rebuilt for any pair of dates.
- Policies issued before this release have no versions. The code then falls back to the current nominees. A real migration must create version 1 for each old policy.
- Endorsements with pro-rata premium are R2. Only issue, nominee change, cancellation and expiry write versions today.
