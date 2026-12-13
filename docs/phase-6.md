# Phase 6: distribution, commissions, renewals, dashboards, regulatory

Status: complete. Synthetic data only; rates and rules are illustrative and must be verified with IDRA and counsel.

## Built
- Tables (RLS): `intermediary`, `commission_rule`, `commission_accrual`, `renewal_notice`; `policy` gains `intermediary_id` and `renewal_of_id`; new status `EXPIRED`. Migration `20261218090000_distribution_commission_renewals`.
- **Intermediaries**: licensed seller per insurer (type AGENT, BANK_CA or BROKER, licence number and expiry, status). Seed: Alpha agent (non-life only, so blocked), Beta life agent (persona 26), bank RM and broker for both insurers. An insurer can suspend or reactivate a seller (audited); a suspended seller cannot sell.
- **Assisted-digital sale** (`/v1/intermediary/sales`): the seller runs the journey for a registered customer using the same proposal pipeline (e-KYC, consent, nominee rules); the customer confirms and pays on their own phone. The policy is tagged with the channel and intermediary; every sale is audited.
- **Regulation as configuration**: `commission_rule` per insurer, line and seller type. The seeded rule says an individual agent may not sell or earn on non-life (Health, Motor), reflecting the reported 1 Jan 2026 discontinuation of non-life agent licences. A blocked sale is refused with the rule's reason, and the attempt is recorded in the audit log.
- **Commission engine**: accrues on payment capture (first-year rate, or the renewal rate for a renewal); amounts round down to the paisa; a free-look cancellation writes a clawback so the net is zero; statements per seller with monthly totals. Illustrative rates: life agent 30%/5%, bank corporate agent life 20%/3% and non-life 10%/10%, broker non-life 15%/10%.
- **Bank RM** and **broker** have no claims authority: they are refused on every `/v1/tenant/claims` route.
- **Renewals**: `GET /v1/tenant/renewals` lists policies ending within N days, each with a re-rated renewal premium on the product's current LIVE version and a transparent **lapse-risk score** (rules-based, with named factors: open complaint, rejected claim, price increase, late payment, no adviser, imminent expiry, smooth claim). `offer` creates a renewal policy in `PAYMENT_PENDING` which the customer pays with the normal flow; it starts at the old end date. `run-reminders` sends one SMS per policy per stage (30, 15, 7 days) and is idempotent. `sweep-expired` marks policies past their end date `EXPIRED`. All of it uses the business clock, so it is demonstrable with time travel.
- **Dashboard** (`/v1/tenant/dashboard`): policies in force, written premium by line and channel, funnel, claim settlement ratio, average TAT and SLA breaches, complaints (open, overdue, escalated), open fraud signals, commission payable, renewals due, illustrative loss ratio, and a prioritised "what needs my attention" list with links.
- **Regulatory export** (`/v1/tenant/regulatory/export?section=policies|claims|complaints&format=csv|json`): template-format rows with no names, NIDs or mobile numbers; each export is audited.
- **Regulator portal** (`/v1/regulator/stats`): aggregated per-insurer statistics only (policies, premium, claims, settlement ratio, average TAT, complaints). No individual records.
- Web: `/portal/distribution` (agent, bank RM, broker), `/portal/dashboard`, `/portal/renewals`, `/portal/regulator`, with nav links.

## Verification
API tests 94 pass, twice in a row (13 new: commission maths, risk score and reminder stages as pure tests; non-life agent blocked with audit evidence; seller scoped to authorised insurers; broker sale to 15% accrual to statement; life agent 30% and free-look clawback to zero; bank RM refused on claims and dashboard; suspension blocks sales; time-travelled renewal with reminders sent once, offer, renewal start date, 10% renewal commission, EXPIRED sweep; dashboard; export without personal identifiers and as CSV; regulator-only access). `e2e/phase6.cjs` passes with no page errors and no unexpected failed requests.

## Known gaps
- The customer confirmation of an assisted sale is a boolean; production needs an OTP to the customer.
- Commission is on the total premium paid, not net of VAT; no tiers, overrides, hierarchies (unit manager, branch), leads or payout runs.
- No intermediary onboarding UI or licence-expiry alerts; sellers are seeded.
- Lapse risk is rule-based and illustrative; there are no instalments, grace or reinstatement yet (annual premiums only).
- The regulator portal shows tenants' aggregate counts only and has no drill-down; the export format is a template, not IDRA's real format.
