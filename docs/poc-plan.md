# Rokkhok: Proof of Concept Master Plan

> Status: approved. Source of truth for the POC scope and delivery plan.
> Regulatory and market facts below come from public news and secondary sources (researched Dec 2026). They must be confirmed with IDRA, Bangladesh Bank, BFIU and Bangladeshi counsel before anything goes live.

---

## 0. Context

Rokkhok is planned as an insurance ecosystem platform for Bangladesh, not just an aggregator. A Core Insurance System (CIS) sits at its centre, with distribution, claims, payments, partners and AI around it. It serves customers, insurers, intermediaries, banks, hospitals, garages and corporates.

The repo (`rezvirashid-rgb/insuretech`, branch `claude/kind-bohr-8j4qry`) is empty, so this is greenfield.

**Decisions already made:**

| Decision | Choice |
|---|---|
| POC audience | Insurer pilot pitch: convince 1–2 insurers to become design partners |
| Lines | Life + Health + Motor |
| Stack | TypeScript: Next.js + NestJS + PostgreSQL, as a modular monolith |

**The single sentence the POC must prove:**
> *"One configurable core and one set of digital journeys can run Life, Health and Motor end-to-end for several insurers. It cuts claim turnaround visibly, keeps the insurer in control of every decision, and makes regulatory compliance automatic."*

---

## 1. Market research: what we learned and what changes in the plan

### 1.1 Bangladesh market facts that shape the product

| Finding | Implication for Rokkhok |
|---|---|
| Insurance penetration is about 0.4–0.5% of GDP. Most local insurtechs are aggregators. | Differentiate on **claims and the insurer core**, not on comparison. |
| **Claims are the industry's biggest problem.** Settlement in 2025: life about 66.5%, non-life about 28.5%. About Tk 70bn of claims are outstanding. IDRA calls claims settlement its top priority. | **Claims transparency and turnaround (TAT) is the headline value proposition.** Build SLA timers, settlement-ratio dashboards and regulator-ready claims reports. |
| An IDRA directive (Oct 2026, single trade source) links insurer claims-settlement speed to how soon brokers can write new business. | Insurers now have a commercial reason to fix claims speed. This strengthens the pitch. |
| **Non-life individual agent licences were scrapped from 1 Jan 2026.** Commissions are allowed only to licensed agents and brokers. | The commission engine must be **regulation-aware per line**. Life agents continue. Non-life goes through direct, broker and corporate-agent (bank) channels. Rokkhok cannot earn non-life commission without a licence. |
| IDRA's UMP has become **IIMS**. Premiums are accepted only after the data is sent to UMP. **E-receipts are mandatory.** Unique Policy and Cover IDs are planned. The Bima Tathya app lets policyholders verify policies. | Build a **Regulator Gateway adapter** (mocked in the POC): register policy → get unique ID → issue e-receipt → sync. Insurers get "compliance by default". |
| **BFIU e-KYC guidelines for insurers (Mar 2026)** are tiered (e.g. simplified for life sum assured up to Tk 20 lakh). The implementation deadline is **31 Dec 2026**. | Tiered e-KYC engine: the KYC tier is chosen by product and sum insured. This is a timely selling point. |
| Banks can act as **corporate agents** (bancassurance guideline, Dec 2023). The insurer remains solely responsible for claim settlement. | Bank RM portal and corporate-agent role. Claims always route to the insurer. |
| **TPAs are reportedly not authorised in Bangladesh.** Insurers handle health claims in-house. Health insurance is mostly *group* cover attached to life insurers. | Rokkhok is **not a TPA**. The hospital portal is an insurer-controlled tool, and adjudication stays with the insurer. **Group health must be in scope.** |
| Motor third-party insurance has **not been mandatory** since the Road Transport Act 2018. IDRA piloted "Motor Liability Insurance" in Aug 2025, with weak uptake. Making it mandatory again is being discussed. | Motor POC = **comprehensive/own-damage + Motor Liability**. The product engine must handle a future compulsory regime as configuration. |
| **Personal Data Protection Ordinance 2025** (No. 61), amended Feb 2026 (No. 23): localisation now limited to "restricted" personal data and critical information infrastructure. | Data classification from day one (health and NID data = sensitive), a consent ledger, and a deployment option in Bangladesh. The POC uses **synthetic data only**. |
| **IDRA Regulatory Sandbox Guideline 2023**: startups apply with a BASIS eligibility certificate. It covers product, digital marketing, claims and underwriting testing. | A pilot path: POC → sandbox application with a design-partner insurer. |
| Porichoy (the Election Commission NID gateway) is reportedly licensed mainly to Bangladesh Bank-regulated entities and PSOs. | NID verification goes through the **insurer's** access or a licensed KYC provider. Build an adapter, never a hard dependency. |
| MFS (bKash/Nagad) premium collection is permitted. bKash offers tokenized checkout, refunds and B2C payout APIs. | A Payment Orchestration adapter per provider. Funds always settle to **insurer merchant accounts**. |
| Many Bangladeshi insurers are **Islamic (Takaful)**. | The product model must allow Takaful fields (participant fund, wakalah fee, surplus). Model them in the POC, build them in the MVP. |

### 1.2 Competitive landscape (Bangladesh)

| Player | Model | What we learn and how we differ |
|---|---|---|
| **Labaid InsureTech** (Apr 2026) | Hospital-group-backed multi-line app: e-KYC, cashless care, online claims, AI fraud detection; partners include Pragati and Chartered Life | Closest competitor, and proof the market is ready. We differ by being **insurer-neutral infrastructure** (core + claims + compliance for any insurer and any hospital), not a single hospital group's channel. |
| **Waadaa.Insure** | Digital marketplace; partners include Guardian Life, Green Delta and Aunkur (agri data) | *Probably the "Wadaal" in the handwritten notes.* An aggregator with no core. |
| **Chhaya** | Embedded microinsurance via MFIs and remittance providers | Embedded distribution works in Bangladesh. Our partner API should support it. |
| Bimafy, Milvik/BIMA, Surokkha, GoodHope | Aggregators and microinsurance | Comparison alone is commoditised. |
| Insurers' own digital efforts (Guardian Life, Green Delta, MetLife) | Insurer apps | Potential **customers** for the system-of-engagement model. |

### 1.3 Global reference platforms and what we borrow

| Reference | What to borrow |
|---|---|
| **Socotra / Guidewire / Duck Creek / EIS** (cloud cores) | Configuration-driven products with **product inheritance** (base product → variants). API-first core. Separate Policy, Billing and Claims domains with shared data. |
| **openIMIS** (open-source health insurance management) | Health-facility claim submission, claim review with an optional AI anomaly module, a FHIR claims API, and facility-scoped access. A good domain reference for health claims. |
| **NHCX (India)** | **FHIR-based** exchange for eligibility, pre-auth and claims between hospitals and insurers. Lesson: *hospital onboarding is the bottleneck*, so offer a zero-integration web portal first and an API second. |
| **Bima Sugam (India)** | Regulator-led marketplace plus an e-insurance account per citizen. Lesson: if IDRA builds national rails, Rokkhok must **connect to them**, not compete with them. This validates the Universal Customer ID. |
| **Policybazaar / PB Partners** | Marketplace plus an agent platform-as-a-service. Claims assistance is the main trust driver. |
| **bolttech** | An embedded API that covers the **full loop** (quote → bind → pay → service → claim), not only distribution. |
| **Lemonade** | AI straight-through processing for simple claims with a low expense ratio. We copy the *pattern* but keep insurer approval, per the brainstorm and Bangladeshi rules. |
| **Ping An / ZhongAn** | Ecosystem value-added services (health services around insurance). This is our VAS layer later. |

---

## 2. POC scope

### 2.1 In scope (built and demoable)

| Line | Depth | End-to-end flows |
|---|---|---|
| **Health: retail family plan** | Deep | Quote → e-KYC → underwriting questions → pay → e-policy and e-card → **hospital eligibility check (QR e-card) → cashless pre-auth → final bill → settlement** → reimbursement claim |
| **Health: group (corporate)** | Light | HR uploads employee CSV → members enrolled → e-cards → the same hospital flow works for group members |
| **Motor: private car or motorbike** | Deep | Comprehensive + Motor Liability quote → issue → **FNOL with photos → garage estimate → surveyor assignment → survey report → approval → payout to garage or customer** |
| **Life: term** | Thin | Quote → tiered e-KYC → nominee(s), with an appointee for a minor → premium schedule (monthly/annual) → grace and lapse → **death claim by nominee** → two-level approval → payout |

Cross-cutting features in scope: product configuration with maker-checker approval, multi-insurer tenancy, payment orchestration (sandbox), e-receipt and regulator gateway (mock), complaints, renewals, regulation-aware commissions, dashboards, the AI layer, audit, Bangla and English, and two operating models (system of record and system of engagement).

### 2.2 Explicitly out of scope for the POC

Real money, real NID/Porichoy, real IIMS, real SMS and WhatsApp, real insurer cores. Also out: reinsurance, general ledger and statutory accounts, actuarial reserving, life maturity/surrender/loans, Fire, Marine, Travel, Agri/Cattle, a native mobile app (the POC is a PWA), Takaful *execution*, production-grade high availability and disaster recovery.

All of these exist as **adapter interfaces or schema hooks**, so the MVP can switch them on without redesign.

### 2.3 Assumptions

- Team: 1 tech lead, 2 full-stack engineers, 1 frontend engineer, 0.5 designer, 0.5 QA, 1 product/insurance domain lead (founder), and part-time legal counsel. **About 12 weeks.** With one engineer plus AI-assisted development, expect about 20–24 weeks; cut in the order given in §13.
- All personas, insurers, hospitals and garages are **fictional** (e.g. "Alpha Demo Insurance", "Demo City Hospital"). No real insurer or hospital names or logos are used without written permission.
- Rates and tariffs are **illustrative, not actuarial**, and labelled as such in the UI. They are replaced with a design partner's real rate card when one is available.

---

## 3. Personas and portals

| Persona | Portal | Key POC capabilities |
|---|---|---|
| Customer (Rahima, Dhaka; Karim, Chattogram) | Customer PWA (BN/EN) | OTP sign-up, family, AI assistant, compare, buy, pay, e-policy, e-card, claims, complaints, renewals |
| Nominee | Customer PWA (limited) | View permitted policy facts, file a death claim |
| Corporate HR | Corporate portal | Employee CSV upload, member list, e-cards, group claims view |
| Insurer: Product Manager | Back-office | Build, clone and test products; submit for approval |
| Insurer: Head of Underwriting | Back-office | Approve products (checker), review referred proposals |
| Insurer: Claims Officer / Manager | Back-office | Claim queue, AI summary, rule checks, approve within authority limit |
| Insurer: Finance | Back-office | Payout release (maker-checker), reconciliation breaks |
| Insurer: CEO / Compliance | Dashboard | Settlement ratio, TAT, complaints, regulatory export |
| Life agent (licensed) | Agent PWA | Leads, assisted sales, commission statement |
| Bank RM (corporate agent) | Bancassurance portal | Refer and sell life products, track status (no claim adjudication) |
| Broker | Broker portal (light) | Multi-insurer quotes for non-life, client book |
| Hospital desk | Partner portal | QR/member eligibility, pre-auth, enhancement, final bill, payment status |
| Garage | Partner portal | Estimate upload, repair status, payment status |
| Surveyor | Surveyor PWA (offline-capable) | Assigned surveys, geotagged and timestamped photos, report |
| Regulator (demo only) | Read-only portal | Aggregated claims and complaints stats (shows the "regulator interface" idea) |
| Platform admin | Admin | Tenants, partners, adapters, feature flags, Demo Director |

**Access principle:** role + organisation + relationship scope (ABAC). A hospital sees only members who present to it, and only health data. A garage sees only the motor claims assigned to it. A bank RM sees only customers it referred. Insurer A never sees Insurer B's data.

---

## 4. Architecture

### 4.1 Shape

A **modular monolith** in NestJS. Each module owns its own tables and exposes a service interface. Modules talk to each other only through those interfaces and domain events, enforced by lint rules (`eslint-plugin-boundaries`). This keeps the transactional consistency insurance needs, while allowing modules to be split out later.

```
┌──────────────────────────── Presentation (Next.js PWA, route groups per portal) ───────────────────────────┐
│ customer · corporate · insurer back-office · agent/bank/broker · hospital/garage/surveyor · regulator · admin │
└──────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
        │ REST (OpenAPI, typed client)                         │ Partner/Embedded API (API keys + HMAC webhooks)
┌───────▼──────────────────────────────────── NestJS modular monolith ───────────────────────────────────────┐
│ Edge: auth · tenant resolver · RBAC/ABAC guard · rate limit · idempotency · audit interceptor · i18n        │
│ Domain: identity · party(customer) · kyc · consent · product-config · rating · quotation · underwriting ·   │
│         policy · billing · payments · claims · preauth · health-core · motor-core · life-core · partners ·  │
│         distribution · commission · complaints · renewals · documents · notifications · workflow · ai ·     │
│         analytics · regulatory · integration(adapters) · audit · demo                                       │
│ Platform: outbox + event bus · BullMQ jobs/SLA timers · rules engine · expression evaluator · PDF renderer  │
└──────────┬───────────────┬────────────────┬──────────────────┬──────────────────┬──────────────────────────┘
      PostgreSQL 16     Redis 7         MinIO (S3)        Mailpit (email)    Adapter mocks: Payment, SMS,
      (RLS per tenant)  (queues/cache)  (documents)                          WhatsApp, NID, IIMS, BRTA, AI,
                                                                             Legacy core (mock-legacy app)
```

### 4.2 Architectural principles

1. **API-first.** Every capability is an API before it is a screen. OpenAPI is generated, and the typed client is generated from it.
2. **Multi-tenant by default.** `tenant_id` is on every tenant-owned row, enforced by **Postgres row-level security**. `SET LOCAL app.tenant_id` is applied per transaction through a Prisma client extension, plus an app-level guard and automated cross-tenant tests.
3. **Configuration over code.** Products, rating, underwriting, claim rules, approval authority, commission eligibility, SLAs and KYC tiers are all versioned data.
4. **Line-specific engines over shared core.** Health, Motor and Life each have their own core module (state rules, calculations) on top of shared party, policy, billing, claims and document services. There is no single generic engine.
5. **Insurer authority is preserved.** The platform *recommends* and *instructs*. Named insurer roles *decide*. No payout runs without an approval recorded against an authority limit.
6. **Funds never touch Rokkhok.** The merchant of record is the insurer, and payout instructions run against the insurer's disbursement account.
7. **Every material action is auditable.** An append-only, hash-chained audit log records actor, reason, before/after state and correlation ID.
8. **Reliable integration.** A transactional outbox, idempotency keys on every write and payment, webhook signature checks, and retries with dead-letter queues.
9. **Explainability.** Every rule or AI output stores a trace (which inputs, which rule or prompt version, what confidence).
10. **Ready for national rails.** Health messages are FHIR-aligned and the regulator gateway is an adapter, so IIMS, a future national claims exchange or a national marketplace plug in rather than requiring a rewrite.

### 4.3 Two operating models (key demo)

- **System of record (Insurer A):** Rokkhok's CIS holds the policy, billing and claims records.
- **System of engagement (Insurer B):** the policy of record lives in the insurer's legacy core (`apps/mock-legacy`). Rokkhok runs the journeys, holds a *shadow* policy and talks to the legacy core through a `CoreSystemPort` with two implementations: `NativeCoreAdapter` and `LegacyCoreAdapter`. The UI shows the sync status. This handles idempotent retries, ID mapping and reconciliation between the two systems.

---

## 5. Domain model (core entities)

| Area | Entities (key fields) |
|---|---|
| Tenancy & identity | `Tenant` (insurer), `Organization` (type: INSURER, BROKER, BANK_CA, HOSPITAL, GARAGE, SURVEYOR_FIRM, CORPORATE, PLATFORM, PSP), `User`, `Membership` (user, org, roles, scopes), `ApiClient` |
| Party / customer | `Party` (**UCID**, person or company), `PartyIdentity` (NID, passport, birth registration, TIN, trade licence, all encrypted), `PartyRelationship` (spouse, child, employee), `PolicyholderLink` (party ↔ tenant ↔ insurer customer number) |
| KYC & consent | `KycRecord` (tier, method, evidence, status, expiry), `Consent` (purpose, data categories, recipient org, granted/revoked, channel) |
| Product | `Product`, `ProductVersion` (JSON definition, status, effective dates, parent version for inheritance, `regulatoryApprovalRef`), `ProductTestCase` |
| Sales | `Quote` (input snapshot, pinned product version, premium breakdown, rating trace, expiry), `Proposal` (answers, declarations, documents), `UnderwritingCase` (decision, reasons, referral, underwriter) |
| Policy | `Policy` (number, regulator unique ID, status, term, line, channel, intermediary), `PolicyVersion` (effective-dated; endorsements create versions), `InsuredPerson`, `InsuredVehicle`, `Nominee` (share %, appointee for a minor), `Coverage` instance, `ECard` |
| Billing & payments | `PremiumSchedule`, `Installment`, `PaymentIntent`, `PaymentAttempt`, `ProviderTransaction`, `Refund`, `Receipt` (e-receipt plus regulator sync status), `Disbursement`, `LedgerEntry` (simple double-entry subledger), `ReconRun`, `ReconItem` |
| Claims | `Claim`, `ClaimLine` (benefit, claimed, eligible, approved, reason codes), `ClaimDocument`, `Extraction` (fields with confidence), `Assessment`, `SurveyReport`, `Reserve` (initial and movements), `FraudSignal`, `ApprovalTask` (authority level), `ClaimStatusHistory` with SLA clocks |
| Health | `ProviderNetwork`, `ProviderTariff`, `PreAuth` (estimate, approved, validity, enhancements), `BenefitUtilisation` (sub-limits, annual limit consumption) |
| Motor | `Vehicle` (registration, chassis, engine number, IDV), `GarageEstimate`, `PartsTariff`, `SurveyorAssignment` |
| Life | `LifeAssured`, `PremiumPaymentTerm`, `LapseEvent`, `ReinstatementRequest` |
| Distribution | `Intermediary` (type, licence number, expiry, lines permitted), `Hierarchy`, `Lead`, `CommissionRule` (per line, channel and regulation), `CommissionAccrual`, `CommissionStatement` |
| Service | `Complaint` (category, linked entity, SLA, escalation level, resolution), `Endorsement` request, `Renewal` offer |
| Platform | `AuditEvent` (hash chain), `OutboxEvent`, `Job`, `NotificationMessage`, `Template`, `FeatureFlag`, `AdapterConfig`, `AiDecisionLog` |

**Money** is stored as integer *paisa* with currency `BDT`. **Dates** use the `Asia/Dhaka` timezone for business rules and are stored in UTC.

---

## 6. Key state machines

**ProductVersion:** `DRAFT → IN_REVIEW → APPROVED (checker ≠ maker) → LIVE → SUSPENDED → RETIRED`. LIVE requires all test cases to pass and a `regulatoryApprovalRef` (a placeholder in the POC).

**Policy:** `QUOTED → PROPOSED → UW_PENDING ↔ UW_REFERRED → ACCEPTED | DECLINED → PAYMENT_PENDING → IN_FORCE → (ENDORSED vN) → GRACE → LAPSED → REINSTATED | EXPIRED | RENEWED | CANCELLED (free-look/refund) | TERMINATED_BY_CLAIM`

**Payment:** `CREATED → PENDING_CUSTOMER → AUTHORIZED → CAPTURED → SETTLED | FAILED | EXPIRED`, with refunds `REFUND_PENDING → REFUNDED (full/partial)`.

**PreAuth:** `REQUESTED → QUERY_RAISED ↔ RESPONDED → APPROVED | PARTIALLY_APPROVED | DENIED → ENHANCEMENT_REQUESTED → … → FINAL_BILL_SUBMITTED → (becomes Claim) → SETTLED`

**Claim:** `INTIMATED → DOCS_PENDING → VERIFICATION (auto checks) → ASSESSMENT (medical/survey) → RECOMMENDED (approve/partial/reject + reasons) → APPROVAL_PENDING (level n) → APPROVED | REJECTED → PAYMENT_INSTRUCTED → PAID → CLOSED`. Also `REOPENED`, `APPEALED → COMPLAINT`. Each state has an SLA clock (configurable per insurer) with breach alerts.

**Complaint:** `OPEN → ACKNOWLEDGED → INVESTIGATING → RESOLVED | ESCALATED (L2/L3) → CLOSED`, with SLA timers.

State machines are implemented as explicit transition tables (XState-style definitions in code). Every transition is guarded, audited and emits an event.

---

## 7. Module specifications (functional requirements)

### 7.1 Identity, onboarding, KYC and consent
- Mobile OTP (+880 format, throttling, 5-minute expiry, lockout). Staff use password + OTP (TOTP as an MVP option).
- **Universal Customer ID**: one Party across insurers. Insurer-specific policyholder numbers sit behind it.
- Individual and corporate registration. Dependents and family. Nominees with share percentages and a mandatory appointee for a minor.
- **Tiered e-KYC engine**: product + sum insured → required tier (simplified or regular) → methods (NID OCR + face match + NID gateway check, all mocked). Store the evidence and the decision. Video KYC is a stubbed step.
- NID OCR via Document AI (front and back), with format validation for 10/13/17-digit NIDs.
- **Consent ledger**: purpose-based (e.g. "share my health data with Demo City Hospital for a cashless claim"), revocable, and shown in the customer profile.

### 7.2 Product Configuration Engine (the centrepiece)
- **Typed schema per line** (zod), so it is not a free-form form builder. A base `ProductDefinition` contains:
  - Identity: code, line, insurer, name EN/BN, category, Takaful flag and fields
  - Eligibility: age bands, relationship rules, vehicle age, sum-insured bands
  - Coverages and benefits: limits, sub-limits (room rent, maternity, OPD), deductible, co-pay, waiting periods, riders
  - Exclusions: coded, with wording EN/BN
  - **Rating**: factors, rating tables (age × SI, vehicle CC × age), loadings and discounts, a formula in a **safe expression language** (no `eval`; e.g. a JSONLogic-based evaluator plus decision tables), taxes and fees (VAT/stamp duty configurable), and rounding rules
  - Underwriting rules: auto-accept, refer or decline thresholds, medical questions → decision rules
  - Lifecycle: payment frequencies, free-look days, grace days, renewal rules, lapse and reinstatement rules
  - Documents required (per stage) and claim document checklists
  - Distribution: allowed channels, and commission eligibility (respecting the non-life rule)
  - Templates: policy schedule, wording, e-card, e-receipt
- **Product inheritance**: a variant overrides selected fields of its parent version.
- **Test harness**: the insurer saves test cases (input → expected premium or decision). Publishing is blocked unless all pass. A **rating trace viewer** shows how each taka was calculated.
- Maker-checker lifecycle, a version diff view, and effective dating. Quotes and policies pin the exact version.
- **Seed products** (illustrative): Family Health Shield (retail), Group Health Basic (corporate), Motor Private Car Comprehensive, Motor Liability (pilot-style), Motorbike Comprehensive, Term Life Secure.

### 7.3 Quotation, comparison and purchase
- A quote API evaluates every eligible live product across tenants. A comparison view shows premium, key benefits, exclusions and the insurer's **claims settlement stats** (a strong trust differentiator).
- Proposal: underwriting questions, declarations, document upload. Underwriting decisions are auto, referred (to the insurer queue) or declined, with reasons.
- Pay → issue → e-policy PDF (Bangla fonts) + e-card (QR) + e-receipt → regulator registration (mock) → SMS/email/WhatsApp (mock).
- **Assisted-digital mode**: an agent, bank RM or broker runs the same journey on the customer's behalf. The customer confirms by OTP. This serves customers with low digital literacy.

### 7.4 Policy servicing
- Endorsements: nominee change, address change, add a dependent (pro-rata premium), vehicle details change. Each creates a new policy version and an audit record.
- Cancellation in the free-look window with a refund. Lapse and reinstatement for life. Duplicate policy document download.
- Policy verification page: a QR on the e-policy leads to an authenticity check (mirroring Bima Tathya).

### 7.5 Billing, payments, receipts and reconciliation
- A `PaymentProviderPort` with mock adapters that mimic **bKash tokenized checkout** (grant token → create → execute → query → refund), **Nagad**, **SSLCOMMERZ**, **aamarPay** and bank transfer. Each adapter has realistic redirect pages and callbacks.
- Webhook/callback verification, **idempotency keys**, a state machine, and retries for pending payments.
- **Premium collections and claim disbursements are separate rails** with separate configured accounts per insurer.
- Disbursement port: bKash B2C and bank (BEFTN/NPSB) mocks. Release requires finance maker-checker.
- Subledger: premium receivable, premium received, refunds payable, claims payable, claims paid, commission payable.
- **Reconciliation job**: provider settlement file vs internal transactions vs insurer expectations. Matched, unmatched and amount-mismatch breaks go to a queue with resolution actions.
- E-receipts are generated for every premium and pushed to the regulator gateway mock. The UMP rule ("premium accepted only after the data is sent") is modelled as a configurable pre-condition.

### 7.6 Claims (the differentiator)
- **Health:**
  - Cashless pre-auth from the hospital portal: eligibility via the QR e-card or member ID → pre-auth with diagnosis, estimate and documents → insurer decision → enhancements → final bill → claim → settlement to the hospital.
  - Reimbursement claims from customers.
  - Benefit-utilisation tracking (sub-limits and annual limit).
- **Motor:** FNOL (mobile, with photos, geotag and time) → garage estimate → **surveyor assignment** (round-robin by area) → survey report from the offline-capable surveyor PWA → parts/labour tariff check → approval → payout to the garage or customer. Salvage and total loss are flagged but not processed.
- **Life:** death claim by the nominee → document checklist (death certificate, NID, nominee proof) → contestability check (claim within N years of inception → investigation route) → two-level approval → payout split by nominee share.
- **Automated verification** (rules): policy in force on the loss date, premium paid, waiting period over, coverage applies, exclusions, sub-limits, duplicates.
- **Document AI** extracts bill line items, diagnosis, dates, provider, amounts and police-report fields. A side-by-side review UI shows each field's confidence. A human confirms.
- **Fraud and anomaly signals** (explainable, never auto-reject):
  - document hash duplicates
  - perceptual-hash photo reuse
  - the same bank or MFS account across unrelated claimants
  - early claims after inception
  - bill amounts above the provider tariff or peer percentile
  - mismatched dates or geolocation
  - frequent claimants
- **Configurable approval matrix** per insurer (e.g. ≤ Tk 50k claims officer; ≤ Tk 5 lakh manager; above that, committee), plus an optional **straight-through processing (STP) lane**. The insurer can enable it for low-value, low-risk, all-rules-green claims. Even then, approval is recorded as "auto-approved under the insurer policy *X* version *Y*", and the policy is itself approved by a named role.
- Claim status tracking for the customer and partner, with notifications at every state. Settlement advice PDF.
- **Claims SLA dashboard**: TAT per stage, breaches, settlement ratio. This links directly to IDRA's claims priority.

### 7.7 Partners
- Registry for hospitals (network, tariffs, cashless enabled), garages (cashless enabled, labour rates) and surveyor firms (licence, area).
- Health messages are **shaped on FHIR** `CoverageEligibilityRequest/Response`, `Claim` (use = preauthorization or claim), `ClaimResponse` and `Communication`. The partner API accepts these JSON shapes, so future national-exchange interoperability is cheap.
- Partner API keys, scoped tokens and HMAC-signed webhooks for status changes.

### 7.8 Distribution and commissions
- Intermediary onboarding: licence number and expiry, permitted lines, hierarchy (life agent → unit manager → branch), territory.
- Lead capture and allocation, assisted sales, follow-up tasks, renewal follow-up.
- **Commission engine with regulation-aware rules**: life agent commission by year of premium. Non-life commission only to a licensed broker or corporate agent (individual non-life agents are blocked by a rule). Bank corporate agent per agreement. Accruals happen on premium settlement; clawback on free-look cancellation; statements.
- Bank RM portal (bancassurance): refer or sell, track status, and **no claims authority** (claims go directly to the insurer).

### 7.9 Renewals and retention
- Renewal offers generated N days before expiry (configurable), with re-rating against the current product version.
- Reminder cadence via SMS, email and WhatsApp (mock), and one-click renewal payment.
- **Lapse-risk score** (rules-based: missed installments, engagement, claim experience) shown to the agent or insurer.
- Cross-sell suggestions (e.g. a motor customer with no health cover). The AI explains the reason, and a human or the customer decides.

### 7.10 Complaints and disputes
- Raise from a claim, policy or payment. Categories. SLA by category. Escalation levels. Resolution with reason codes.
- Links to the claim appeal flow. The data feeds the regulator report and insurer dashboard.

### 7.11 AI and automation layer
One `AiPort` with a **Claude implementation** and a **deterministic mock** (used for tests and as a demo fallback).

| Capability | POC behaviour | Guardrails |
|---|---|---|
| Sales assistant (BN/EN chat) | Needs analysis → **calls the quote API through tool use**. It never invents products or premiums. | Grounded on the live catalogue. Fixed disclaimers. Hands off to a human. |
| Onboarding assistant | Guides the form and explains document requirements | No decisions |
| Document AI | Classify the document + extract fields with confidence (NID, bills, prescriptions, discharge summary, police report, vehicle registration) | Human confirmation required. Confidence thresholds per field. |
| Claims triage summary | Summarises the claim file and lists *rule-engine* findings and inconsistencies for the assessor | The LLM summarises. Rules decide facts. |
| Fraud explanation | Explains why the rule and statistical signals fired | Never rejects a claim |
| Support assistant | Answers questions about *the customer's own* policy (grounded on policy data + wording) | Tenant- and party-scoped retrieval only |
| Renewal / agent copilot | Suggests next-best actions | Suggestions only |

**AI governance:**
- `AiDecisionLog`: model, prompt version, input hash, output, confidence, human override.
- Prompt templates are versioned in the repo.
- A golden evaluation set (about 30 synthetic documents and chats) runs in CI against the mock and on demand against the real model.
- Per-tenant kill switch and cost tracking.
- PII minimisation (send only the needed fields).
- Data-residency note: real customer data must not go to an offshore model until counsel signs off under PDPO. The POC uses synthetic data only.

### 7.12 Analytics, regulatory and dashboards
- **Insurer CEO dashboard**: gross written premium by line and channel, policies in force, conversion funnel, claims intimated/paid/pending, **settlement ratio, TAT by stage**, loss ratio (illustrative), fraud flags, complaints, lapse risk, agent performance.
- **Regulatory export** (CSV/XLSX in an IDRA-like format, as a template): policies issued, premiums, claims settled/outstanding with ageing, complaints.
- **Regulator read-only portal** (demo): aggregated, anonymised market statistics across tenants.
- **Platform admin**: tenant health, adapter status, job queues, audit search.

### 7.13 Notifications
- A template engine (EN/BN, SMS character limits for Unicode), with channels for SMS, email, push and WhatsApp through adapters (mocked: logged and shown in a demo "phone" panel).
- Event-driven: policy issued, payment received, claim status, pre-auth decision, renewal due, complaint updates.

### 7.14 Demo Director (POC-specific)
- One-click **reset and seed** of the world. **Time travel** (a business clock override per tenant) to trigger renewals, grace, lapse and SLA breaches.
- Scenario runners that pre-play steps (e.g. "jump to claim awaiting approval").
- A persona switcher that logs in as any seeded persona.
- A fake phone panel showing SMS, WhatsApp and OTP messages.

---

## 8. APIs and events

**Internal REST (`/v1`)**, grouped by module:
- `auth`, `parties`, `kyc`, `consents`
- `products` (+ `versions`, `test-cases`, `publish`), `quotes`, `proposals`, `underwriting-cases`
- `policies` (+ `endorsements`, `documents`, `ecard`), `payments` (+ `callbacks/{provider}`), `disbursements`, `recon`
- `claims` (+ `documents`, `assessments`, `approvals`), `preauths`
- `partners`, `intermediaries`, `commissions`, `complaints`, `renewals`
- `dashboards`, `reports`, `audit`, `demo`

**Partner / embedded API (`/partner/v1`)**:
- Full loop: `quotes`, `bind`, `payments`, `policies`, `claims`
- Health: `eligibility`, `preauth` (FHIR-shaped)
- Motor: `garage-estimates`
- Webhooks for state changes

**Domain events (outbox)**: `QuoteCreated`, `ProposalSubmitted`, `UnderwritingDecided`, `PaymentCaptured`, `PaymentFailed`, `ReceiptIssued`, `PolicyIssued`, `PolicyRegisteredWithRegulator`, `PolicyEndorsed`, `PolicyLapsed`, `RenewalOffered`, `PreAuthRequested`, `PreAuthDecided`, `ClaimIntimated`, `DocumentExtracted`, `FraudSignalRaised`, `ClaimRecommended`, `ClaimApproved`, `ClaimRejected`, `DisbursementInstructed`, `DisbursementSettled`, `CommissionAccrued`, `ComplaintRaised`, `ComplaintEscalated`, `SlaBreached`.

---

## 9. Security, privacy and compliance controls (built into the POC)

| Control | Implementation |
|---|---|
| Tenant isolation | Postgres RLS + app guard + an automated cross-tenant attack test suite |
| Access | RBAC + ABAC (org, relationship and data-category scope). Least privilege by default. |
| Maker-checker | Product publishing, approvals above authority, payout release, bank/MFS account changes, adapter config changes |
| Sensitive data | Field-level encryption (envelope encryption; KMS mocked) for NID, health data and bank accounts. Masking in UI and logs. |
| Audit | Hash-chained append-only `audit_event`. An audit viewer per entity. |
| Uploads | MIME/type sniffing, size limits, ClamAV scan (container), signed URLs, no public buckets |
| Auth hardening | OTP throttling, lockout, short-lived JWTs + rotating refresh tokens, CSRF protection for cookies, rate limits |
| Data protection | Data classification tags, consent ledger, retention configuration, synthetic data only, a data-export/delete path for the "data subject" |
| App security | OWASP ASVS L1 for the POC (L2 target for the MVP). Dependency scanning and secret scanning in CI. Security headers. |
| AI | No raw NID or health data to the LLM beyond what is needed. Logged decisions. Human-in-the-loop. |

---

## 10. Non-functional requirements (POC level)

- **Performance:** quote under 1 s, reads p95 under 500 ms with seeded data (about 5k policies, 1k claims). A light k6 test.
- **Mobile-first PWA:** usable on low-end Android and slow 3G-class connections. Images compressed on upload. Offline survey capture for surveyors.
- **Bangla-first:** full BN/EN toggle, Noto Sans Bengali in UI and PDFs, Bangla numerals optional, Unicode SMS.
- **Accessibility:** WCAG 2.1 AA basics (contrast, keyboard, labels).
- **Observability:** structured logs (pino) with correlation IDs, OpenTelemetry traces, health checks, and a queue dashboard (Bull Board).
- **Reliability:** idempotent jobs, retries with backoff, dead-letter queue, and a demo reset in under 60 s.

---

## 11. Technology stack and repository layout

| Concern | Choice |
|---|---|
| Monorepo | pnpm workspaces + Turborepo, Node 22 LTS, TypeScript strict |
| API | NestJS 11, Prisma (with an RLS extension), zod (`nestjs-zod`), OpenAPI → generated client (orval) |
| Jobs and events | BullMQ (Redis) + transactional outbox |
| Rules | In-house `packages/rules`: decision tables + JSONLogic-style safe expressions, with traces |
| Web | Next.js 15 (App Router), Tailwind + shadcn/ui, next-intl (BN/EN), TanStack Query, react-hook-form, Recharts, PWA (service worker) |
| Documents and PDF | HTML templates (Handlebars) → Playwright/Chromium PDF (good Bangla shaping), QR generation |
| Storage | MinIO (S3 API); Mailpit for email; ClamAV |
| AI | Claude API through `AiPort` (Messages API with tool use and vision for documents) + mock provider |
| Testing | Vitest (unit), Supertest + Testcontainers (integration), Playwright (E2E, `--trace off`), k6 (load), contract tests per adapter |
| Quality | ESLint (+ boundaries), Prettier, commitlint, Husky; CI on GitHub Actions |
| Local runtime | docker-compose: postgres, redis, minio, mailpit, clamav, api, web, mock-legacy |
| Demo hosting | One small VM with Docker and Caddy (TLS). Production hosting decided in the MVP per PDPO. |

```
/
├─ apps/
│  ├─ api/                 NestJS modular monolith (src/modules/<module>/{domain,application,infra,api})
│  ├─ web/                 Next.js; app/(customer) (corporate) (insurer) (agent) (partner) (regulator) (admin)
│  └─ mock-legacy/         Fake legacy insurer core (system-of-engagement demo)
├─ packages/
│  ├─ shared/              Types, zod schemas, enums, money/date utilities, i18n strings
│  ├─ rules/               Rules + expression engine with traces
│  ├─ product-schemas/     Per-line product definition schemas + seed products
│  ├─ api-client/          Generated OpenAPI client
│  └─ ui/                  Shared UI components (BN/EN aware)
├─ adapters/               (inside api) payment/*, sms, whatsapp, nid, regulator-iims, brta, ai, core-legacy
├─ infra/                  docker-compose, Caddyfile, seed + demo scripts
├─ docs/
│  ├─ architecture.md, domain-glossary.md (EN/BN insurance terms), adr/ADR-00x-*.md
│  ├─ product-spec/ (per module), state-machines.md, api.md, events.md
│  ├─ demo-script.md, personas.md, success-criteria.md
│  ├─ compliance/ (regulatory-matrix.md, data-classification.md, legal-questions.md)
│  └─ research/ (market-and-competitors.md with sources)
└─ .github/workflows/ci.yml
```

**ADRs to record:**
1. Modular monolith
2. Postgres RLS multi-tenancy
3. Money as integer paisa
4. Rules/expression engine choice
5. Outbox + BullMQ events
6. FHIR-shaped health messages
7. Adapter (ports and adapters) pattern for all externals
8. AI human-in-the-loop policy
9. Funds-flow principle (insurer is merchant of record)
10. PWA first, native later

---

## 12. Delivery plan (about 12 weeks)

Each phase ends with a **demoable increment** and passing CI.

### Phase 0: Discovery and design (week 1, runs alongside Phase 1)
- Domain glossary (EN/BN), personas, journey maps, low-fidelity wireframes for the 10 demo flows, design tokens (Rokkhok brand, BN typography).
- Data model v1 and state-machine definitions. ADRs 1–10.
- Demo script v0, and the success criteria signed off by the founders.
- Ask design-partner candidates for a sample rate card, a claim form, an approval matrix and a pre-auth form.
- **Exit:** wireframes and the data model reviewed; the demo script agreed.

### Phase 1: Foundation (weeks 1–2)
- Monorepo, CI, docker-compose, Prisma schema v1 + migrations, RLS policies.
- Auth (OTP + staff), memberships, RBAC/ABAC guard, tenant resolver.
- Audit interceptor + hash chain, idempotency middleware, outbox + BullMQ, business-clock service (for time travel).
- Web shell: portal route groups, login, persona switcher, BN/EN toggle, design system.
- Adapter framework + mock SMS/email + the demo phone panel.
- **Exit:** a persona logs in by OTP and lands in a role-scoped shell. The cross-tenant test suite passes.

### Phase 2: Product Configuration Engine and rating (weeks 2–4)
- `packages/rules` + expression evaluator with traces (heavily unit-tested).
- Per-line product schemas, inheritance, versioning, maker-checker, test harness, diff view.
- Back-office product builder UI (forms per section, rating-table editor, test-case runner, trace viewer).
- Seed the 6 illustrative products across 2 insurers.
- Quote API (multi-insurer) + comparison UI.
- **Exit:** a Product Manager clones Family Health Shield into a "Women Plus" variant with maternity cover, tests it, the Head of Underwriting approves it, and it is quotable live — no deployment needed.

### Phase 3: Onboarding, purchase, payments and issuance (weeks 4–6)
- Customer onboarding, family, nominees, tiered e-KYC (mock NID + Document AI on NID), consent ledger.
- Proposal + underwriting rules + referral queue.
- Payment orchestration with bKash-, Nagad- and SSLCOMMERZ-like mocks, callbacks, idempotency, refunds.
- Issuance: policy numbering, PDF e-policy, QR e-card, e-receipt, regulator gateway mock (unique ID), notifications.
- Customer "My policies", endorsements (nominee change, add dependent), free-look cancellation + refund.
- AI sales assistant (tool-calling the quote API).
- Group health: HR CSV upload → members → e-cards.
- **Exit:** a new customer buys Health, Motor and Life policies, each in under 5 minutes, and an HR user enrols 50 employees.

### Phase 4: Health claims and the hospital portal (weeks 6–8)
- Hospital portal: QR/member eligibility, pre-auth (FHIR-shaped), queries, enhancements, final bill.
- Claims core: claim model, verification rules, SLA clocks, approval matrix, approval tasks, reserves (simple).
- Document AI for bills and discharge summaries + review UI. Claims triage summary.
- Benefit utilisation and sub-limits.
- Settlement: disbursement instruction → finance maker-checker → mock payout → settlement advice → reconciliation.
- Reimbursement claims from the customer app.
- **Exit:** hospital pre-auth → approval → final bill → payout to the hospital, fully audited, with claim TAT visible.

### Phase 5: Motor and life claims, fraud and complaints (weeks 8–9)
- Motor FNOL (photos, geotag), garage portal estimates, surveyor assignment + offline surveyor PWA, tariff checks, payout.
- Life death claim: checklist, contestability route, two-level approval, payout by nominee share.
- Fraud signal engine (duplicate document hash, photo pHash, shared payout account, early claim, tariff outlier) + investigation queue + AI explanation.
- Complaints module linked to rejected claims, with SLA and escalation.
- **Exit:** all three claim types run end-to-end. A planted duplicate bill is flagged. A rejected claim → complaint → escalation → resolution.

### Phase 6: Distribution, renewals, dashboards and regulatory (weeks 9–10)
- Intermediary onboarding, life agent portal, bank RM portal, light broker view.
- Regulation-aware commission engine + statements (including showing that the non-life individual agent is blocked).
- Renewal engine + lapse-risk score + reminder cadence (verified with time travel).
- Insurer CEO dashboard, claims SLA dashboard, regulatory export, regulator read-only portal.
- **Exit:** the "Monday morning" insurer dashboard answers "what needs my attention?", and the regulatory export is generated.

### Phase 7: System of engagement, hardening and pitch readiness (weeks 10–12)
- `mock-legacy` core + `LegacyCoreAdapter`: Insurer B purchase + claim intimation flow through the adapter, with sync status, retries and ID mapping.
- Partner/embedded API: the full loop with API keys + webhooks, demonstrated by a tiny "MFS mini-app" page.
- Demo Director: scenario runners, reset under 60 s.
- Security pass (ASVS L1 checklist, dependency and secret scans), accessibility pass, BN copy review, performance test.
- Docs: architecture one-pager, demo script v1, pilot proposal outline, compliance matrix, open legal questions.
- **Exit:** the 20-minute demo runs from a clean reset 5 times in a row with no manual fixes.

---

## 13. Scope-cut order (if time or people run short)

1. Regulator read-only portal → 2. Broker view → 3. Embedded API demo page → 4. Life reinstatement → 5. Agent copilot → 6. Group health → 7. Life (keep purchase, drop the death claim).

**Never cut:** product engine, health pre-auth, motor claim, approval matrix, audit, tenancy, the system-of-engagement demo.

---

## 14. Demo script (20 minutes, insurer audience)

1. **"Launch a product in 10 minutes"**: clone → add maternity → run tests → maker-checker → live.
2. **Rahima buys family health in Bangla**: AI assistant → compare (shows insurer settlement stats) → bKash-style payment → e-policy, e-card, e-receipt, regulator ID.
3. **Cashless at Demo City Hospital**: QR eligibility → pre-auth → AI-extracted bill → rule checks → officer approves partially → final bill → payout → reconciliation.
4. **Karim's car accident**: FNOL photos → garage estimate → surveyor offline report → tariff outlier flagged → adjusted approval → garage paid.
5. **Fraud catch**: the same hospital bill appears on two claims → flagged with an explanation.
6. **Life death claim**: nominee files → two-level approval → split payout.
7. **Complaint loop**: rejected claim → complaint → SLA breach escalates.
8. **Bank RM sells term life**: commission accrues; a non-life individual agent is blocked by a rule ("regulation as configuration").
9. **Insurer B on its own legacy core**: the same journey, synced through the adapter.
10. **CEO dashboard and regulatory export**: settlement ratio and TAT. Close with: "this is your claims ratio fixed."

---

## 15. POC success criteria

| # | Criterion | Target |
|---|---|---|
| 1 | Product launch without code | Variant live in ≤ 15 min, 0 deployments |
| 2 | Purchase journey | Quote → issued policy in ≤ 5 min (Health, Motor, Life) |
| 3 | Cashless pre-auth | Request → decision in ≤ 5 min in the demo, every step audited |
| 4 | Claim journeys | All 3 lines reach a sandbox payout with a complete audit trail |
| 5 | Authority | 0 payouts without a recorded approval against an authority limit (automated test) |
| 6 | Explainability | 100% of rule and AI outputs carry a trace or confidence |
| 7 | Tenancy and scoping | Cross-tenant and partner-scope test suites pass (0 leaks) |
| 8 | Two operating models | Same purchase + claim intimation on the native and legacy cores |
| 9 | Compliance hooks | Every premium has an e-receipt + regulator ID (mock); KYC tier applied per product/SI |
| 10 | Reliability | Demo from reset 5× consecutively without manual fixes |
| 11 | Market validation | ≥ 3 insurer conversations, ≥ 1 hospital and 1 garage walkthrough, ≥ 1 signed letter of intent or design-partner MoU |

**Go / no-go for the MVP:** criteria 1–10 met, plus at least one design partner willing to share real products and rates and to co-apply to the IDRA sandbox.

---

## 16. Parallel non-code workstreams (start in week 1)

1. **Legal and regulatory opinion**, captured in `docs/compliance/legal-questions.md`:
   - Which entity type Rokkhok needs (technology service provider vs broker vs corporate agent)
   - Whether e-policies and e-signatures are valid under the ICT Act
   - Whether health or NID data counts as "restricted" under PDPO 2025/2026, and what hosting that requires
   - Whether an offshore LLM can process claim documents
   - Sandbox eligibility (BASIS certificate)
   - The current status of the non-life commission ban, the broker cooling-off directive, IIMS API obligations, motor liability mandate plans, and BFIU e-KYC tiers
   - Outsourcing and IT-service agreements with insurers
2. **Design-partner insurer pipeline**: target insurers with weak claims ratios and a strong digital appetite, with a parallel list of Takaful insurers. Get a rate card, claim forms and an approval matrix.
3. **Hospital and garage validation**: shadow one hospital insurance desk and one garage. Map today's paper flow to ours.
4. **Business model** (decision in §18): a tech-platform SaaS fee per insurer + a per-policy/per-claim fee vs a licensed-broker revenue line. Build a simple unit-economics model.
5. **Brand and naming**: Rokkhok (রক্ষক) — trademark check, domain, BN/EN logotype.
6. **Security baseline**: information-security policy draft, ISO 27001 readiness plan for the MVP.

---

## 17. Risks and mitigations

| Risk | Likelihood / impact | Mitigation |
|---|---|---|
| Three lines + group = scope creep | High / High | Tiered depth, the scope-cut order (§13), weekly demo checkpoints |
| Product engine becomes a generic form builder | Med / High | Typed per-line schemas. Expressions only inside rating and rule slots. |
| Regulatory model is wrong (licence, commission, data) | Med / High | Legal workstream in week 1. Never hold funds. Never adjudicate. Rules as config. |
| Hospitals won't integrate | High / Med | A zero-integration web portal first; the API is optional |
| AI misbehaves in a live demo | Med / Med | Mock provider fallback, cached fixtures, human-in-the-loop UI |
| A national platform (IDRA) overlaps with ours | Med / Med | Position as an insurer-side platform that *connects* to national rails (adapters) |
| Labaid or others move faster | Med / Med | Differentiate on neutral infrastructure + claims + compliance for many insurers |
| Insurers fear vendor lock-in | Med / Med | System-of-engagement model, open APIs, data export |
| The POC is mistaken for production | Med / High | "SANDBOX" banners, a synthetic-data watermark, a separate MVP hardening plan |
| Bangla UX quality | Med / Med | Native-speaker copy review, user tests with 5 non-technical users |

---

## 18. Open decisions (with recommended defaults; can be changed later)

| # | Decision | Recommended default |
|---|---|---|
| D1 | Rokkhok's legal and business model | Start as a **technology platform** (SaaS + transaction fees). Assess a broker licence in parallel. |
| D2 | Group health in the POC | **Include (light)**: it is the dominant health product in Bangladesh |
| D3 | LLM provider and data residency | Claude via `AiPort` for synthetic POC data. Decide production hosting after the PDPO opinion. |
| D4 | Mobile | PWA for the POC. Native (Flutter) decided at the MVP based on pilot feedback. |
| D5 | Takaful | Schema hooks in the POC, full support in the MVP |
| D6 | Demo hosting region | Any (synthetic data). Production hosting in Bangladesh or a PDPO-compliant region. |
| D7 | "Wadaal" in the notes | Interpreted as **Waadaa.Insure** (competitor reference). Confirm with the founders. |

---

## 19. After the POC: roadmap

| Stage | Timing | Scope |
|---|---|---|
| **MVP** | Months 4–9 | Real integrations under the design-partner insurer (live payment merchant, SMS gateway, licensed NID/KYC provider, IIMS API), Takaful, Travel, assisted agent app, WhatsApp channel, ASVS L2, pen test, ISO 27001 readiness, Bangladesh-hosted production |
| **Sandbox pilot** | Months 9–12 | 1 insurer, 2–3 hospitals, 1 garage network, capped users under the IDRA sandbox. KPIs: TAT, settlement ratio, NPS, cost per policy. |
| **Scale** | Year 2 | More insurers, Fire, Marine, Agri/Cattle (with farm-data partners), reinsurance admin, GL integration, embedded insurance for MFS and e-commerce, BI warehouse, VAS (telemedicine, pharmacy discounts), splitting high-load modules into services where needed |

---

## 20. Verification (how we prove the POC works)

- **Unit**: rules/expression engine, rating (golden premium tables), state machines (all transitions + guards), commission rules, KYC tiering, money arithmetic. Target ≥ 80% coverage on domain modules.
- **Integration** (Testcontainers Postgres + Redis): RLS isolation, outbox delivery, idempotent payment callbacks, reconciliation matching, approval-matrix enforcement.
- **Contract**: each adapter (payment, disbursement, SMS, NID, regulator, AI, legacy core) passes the same port test suite with mock and real/sandbox implementations.
- **E2E** (Playwright, `--trace off`): the 10 demo flows as persona scripts. Negative tests cover: hospital viewing another hospital's pre-auth, Insurer A viewing Insurer B, payout without approval, a non-life individual agent commission.
- **AI evaluation**: golden set for extraction accuracy (field-level precision/recall) and an assistant grounding check (never quotes a non-catalogue product or price).
- **Performance**: k6 smoke on quote and claim-queue endpoints with seeded volume.
- **Security**: ASVS L1 checklist, dependency and secret scanning in CI, manual auth/authorization review.
- **Demo rehearsal**: `pnpm demo:reset && pnpm demo:verify` (automated scenario run), then 5 manual clean runs.
- **UX**: BN/EN walkthrough by a native speaker, mobile viewport checks, 5 hallway user tests.

---

## 21. First actions once approved

1. Commit `docs/` to branch `claude/kind-bohr-8j4qry`:
   - this plan as `docs/poc-plan.md`
   - `research/market-and-competitors.md` (with sources)
   - `compliance/regulatory-matrix.md` and `legal-questions.md`
   - ADR-001 to ADR-010
   - the domain glossary
   - the demo script v0
2. Scaffold the monorepo, CI and docker-compose (Phase 1), then push.
3. Build Phase 1 to its exit criterion and review it before Phase 2.

---

## Research sources (selected)
- Bangladesh market: Labaid InsureTech launch (fintech.global, The Daily Star, Apr 2026); Chhaya (Future Startup, Feb 2025); Waadaa.Insure partnerships (TBS, The Financial Express); BD insurtech overview (Business Inspection BD).
- Regulation: IDRA sandbox guideline 2023 (The Daily Star, The Financial Express, New Age); UMP/IIMS and e-receipts (The Financial Express, Asia Insurance Review); non-life agent licences and commissions scrapped (TBS, Asia Insurance Review, Jan 2026); broker cooling-off directive (Insurance Business Mag, Oct 2026); claims settlement data (The Financial Express, Insurance Business Mag); BFIU e-KYC guidelines (BSS, Mar 2026); bancassurance (Bangladesh Bank via BusinessPost, The Daily Star, Milliman); PDPO 2025 and the 2026 amendment (The Daily Star, Digital Policy Alert, BD-SCL); motor liability status (TBS, Prothom Alo).
- Global: Bima Sugam (Business Standard, Tata AIA); NHCX (Wikipedia, PIB, Outlook); Da Vinci PAS FHIR IG (HL7); Socotra; openIMIS docs; Policybazaar/PB Partners; bolttech and Lemonade analyses (Sacra, bolttech).
