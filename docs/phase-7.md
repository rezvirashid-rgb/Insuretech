# Phase 7: system of engagement, partner API, demo director, hardening

## What was built
- **Mock legacy core** (`apps/mock-legacy`): a separate process that stands in for an insurer's own core (policies `LEG-…`, claims `LGC-…`, shared-secret header, idempotency keys, outage simulation `/admin/fail-next`).
- **`CoreSystemPort`** with `LegacyCoreAdapter`. Tenant `coreMode` is `NATIVE` (Alpha) or `LEGACY` (Beta, "system of engagement"). Policy issue and claim intimation events enqueue a `LegacySync` row; a drain pushes them with idempotency keys, exponential backoff (5 s × 2ⁿ, capped at 5 min), and FAILED after 5 attempts. Claims wait for their policy's legacy number (ID mapping). Operators can **Sync now**, **Retry failed** and **Reconcile** (shadow premium vs legacy premium) on `/portal/legacy`.
- **Partner / embedded API** (`/partner/v1`): API keys (`rk_test_<prefix>_<secret>`, stored as SHA-256, constant-time compare, shown once), `quotes`, `policies` (bind), `claims`, and **HMAC-signed webhooks** (`x-rokkhok-signature: t=<ts>,v1=<hmac>`) with retries. A partner sees only its own policies and claims. Demo: `/partner-demo` (a mini wallet app).
- **Demo Director**: `POST /v1/demo/reset` (truncate + reseed in under 1 s; the append-only audit log is kept), business clock, sandbox partner key; UI at `/portal/demo`.
- **Hardening**: `x-powered-by` removed, rate limits on `/v1/auth` and `/partner`, security headers on web and API, ASVS L1 checklist (`docs/security-asvs-l1.md`), latency smoke test (`scripts/loadtest.cjs`), unlabeled-input scan in `e2e/phase7.cjs`.

## Verification
- API: 103 tests in 11 files, including `legacy-sync.test.ts` (outage, retry, claim mapping, reconciliation drift, tenant scope) and `partner.test.ts` (key auth, full loop, signed webhook, retry, partner isolation).
- UI: `e2e/phase7.cjs`. Full demo from reset: `scripts/demo-verify.sh 5`.
- Latency (seeded dev DB, local): quote p95 about 40 ms; claim queue p95 under 10 ms.

## Known limits (POC)
- The legacy core is a mock; the real adapter needs the insurer's API and a contract test suite.
- Webhook delivery and sync run in-process timers (BullMQ and a dead-letter queue are the MVP path).
- Demo endpoints exist only with `DEMO_MODE=true` and must never be enabled in production.
- Dependency audit findings are listed in `docs/security-asvs-l1.md`.
