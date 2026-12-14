# Rokkhok

Integrated insurance technology and services platform for Bangladesh: a Core Insurance System with distribution, claims, payments, partner integrations and AI around it.

This repository holds the **Proof of Concept**. Start with [`docs/poc-plan.md`](docs/poc-plan.md).

- Research: [`docs/research/market-and-competitors.md`](docs/research/market-and-competitors.md)
- Compliance working docs: [`docs/compliance/`](docs/compliance)
- Architecture decisions: [`docs/adr/`](docs/adr)
- Glossary: [`docs/glossary.md`](docs/glossary.md)

All data in the POC is synthetic. Integrations are sandboxed mocks.

## Status

Phase 1 (foundation) is built: see [`docs/phase-1.md`](docs/phase-1.md) for what exists, how to run it, what was verified and the known gaps.

```bash
pnpm install && pnpm --filter @rokkhok/shared build
pnpm test        # needs Postgres roles/DBs from infra/init-db.sql
```

## Status
- Phase 1 (foundation): done, see `docs/phase-1.md`.
- Phase 2 (product engine, rating, quotation): done, see `docs/phase-2.md`.
- Phase 3 (purchase, e-KYC, payments, issuance, group health, assistant): done, see `docs/phase-3.md`.
- Phase 4 (health claims, hospital portal, approval matrix, payouts, reconciliation): done, see `docs/phase-4.md`.
- Phase 5 (motor and life claims, fraud signals, complaints): done, see `docs/phase-5.md`.
- Phase 6 (distribution, commissions, renewals, dashboard, regulatory export): done, see `docs/phase-6.md`.
- Phase 7 (legacy-core system of engagement, partner API, Demo Director, hardening, demo script v1): done, see `docs/phase-7.md` and `docs/demo-script.md`. Run `scripts/demo-verify.sh 5` for the clean-reset check.
