# Phase 4: health claims and the hospital portal

Status: complete. Synthetic data, mock provider/Document AI.

## Built
- Tables (RLS): `pre_auth`, `claim`, `claim_line`, `claim_event`, `approval_task`, `disbursement`.
- Hospital desk `/v1/hospital/*` (scoped by the session's own organisation): e-card eligibility (FHIR `CoverageEligibilityResponse` shape, minimum necessary data, audited), pre-auth request (FHIR `Claim use=preauthorization` kept as the request), final bill, own claims and payment status.
- Insurer `/v1/tenant/*`: pre-auth decisions (approve/partial/deny/query; officer limit Tk 50,000, above needs a manager), claim queue/detail, approve/reject, disbursements, reconciliation, metrics.
- Rules (`claims/rules.ts`, pure, unit-tested): policy in force on loss date, waiting period, coverage, deductible/co-pay, per-benefit limit, remaining annual limit, pre-auth cap, duplicate flag. Every cut has a reason code.
- Document AI (mock): extraction with per-field confidence and total-mismatch flag; human review required. Triage summary is composed only from rule findings.
- Authority matrix (default): up to Tk 50,000 officer; up to Tk 5 lakh manager; above that manager then executive. Each level is a different person; only level 1 may reduce line amounts.
- Payout: approval creates an instruction only. Finance maker instructs, a different checker releases. No payout is possible unless every approval level is recorded (tested).
- Reimbursement claims by customers (`/v1/me/claims`), same pipeline.
- Metrics: settlement ratio, average TAT, SLA breaches (72h, uses the business clock). Reconciliation against a settlement file (matched, amount mismatch, missing, unexpected).
- Web: `/portal/hospital`, `/portal/claims`.

## Verification
API tests 69 pass (16 new: rules unit tests, full cashless flow, authority/maker-checker, recon breaks, reimbursement caps, duplicates, rejection, SLA breach via time travel, isolation). `e2e/phase4.cjs` passes: hospital eligibility, pre-auth, manager approval, final bill, claim approval, finance maker-checker, clean reconciliation, hospital sees PAID.

## Known gaps
- Authority matrix and SLA are constants, not per-insurer configuration; no straight-through lane yet.
- No real document upload or OCR; the bill is submitted as structured lines. No enhancement request flow or query/response loop for pre-auth beyond a QUERY status.
- Room-rent and procedure sub-limits are not applied per line; pre-existing exclusions are not evaluated.
- Customer reimbursement has no UI yet (API only). Settlement advice PDF not generated.
- Eligibility lookups are by e-card token only and audit-logged; no per-customer consent check yet.
