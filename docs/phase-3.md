# Phase 3: onboarding, purchase, payments, issuance

Status: complete. All data synthetic; all providers are mocks.

## Built
- Tables (RLS on tenant-owned ones): `policy`, `nominee`, `group_member`, `payment`, `receipt`; global `kyc_record`, `consent`, `ai_decision_log` (replaced by `agent_run` in core release 1).
- Customer API `/v1/me/*`: proposal (e-KYC + consent + underwriting outcome), pay, my policies, free-look cancel (full refund), nominee endorsement (audited), consent ledger (list, revoke).
- Payments: mock providers BKASH, NAGAD, SSLCOMMERZ. Callback `/v1/payments/callbacks/:provider` is HMAC-signed, amount-checked and idempotent. `/v1/demo/payments/:ref/complete` simulates the hosted page (DEMO_MODE only).
- Issuance on capture: policy number, e-receipt (regulator sync flag), mock regulator ID, e-card token, SMS, free-look window; audit and `PolicyIssued` outbox event.
- e-KYC (mock): tier by line and sum assured (life above Tk 20 lakh = REGULAR); only a masked NID is stored; failed attempts are kept as evidence.
- Underwriting: REFER goes to a queue; underwriter or head accepts/declines; unpaid until accepted.
- Group health: HR uploads CSV (validated, max 500 rows), group quoted from the live product, invoice paid, e-cards released only after payment.
- Sales assistant: deterministic mock behind a replaceable contract; answers only from live catalogue quotes, EN/BN, every reply logged.
- Public verify `/v1/public/policies/verify/:number` (status only) and web pages: `/buy/:quoteId`, `/policies`, `/mock-pay/:ref`, `/verify/:number`, `/portal/group`.

## Verification
API tests 53 pass (9 new: issuance, idempotency, signature/amount checks, verify, endorsement, free-look incl. time travel, e-KYC/consent/nominee rules, UW referral, group, assistant). `e2e/phase3.cjs` passes (only failed request is the deliberate e-KYC 422).

## Known gaps
- No real NID OCR / Document AI, face match, or video KYC. No PDF e-policy, QR image (token text only), WhatsApp or email.
- Motor/Life insured-detail forms are not built (insured is a free JSON object); sales is customer-only (assisted sales is Phase 6).
- Refund is recorded, not sent to a provider. Mid-term endorsements other than nominee change (add dependent, pro-rata) are not built.
- Assistant is rule-based, not an LLM. Consent revocation does not yet restrict downstream use.
- Group has one product and no member e-card QR/PDF.
