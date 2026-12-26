# Rokkhok

Integrated insurance technology and services platform for Bangladesh: a Core Insurance System with distribution, claims, payments, partner integrations and AI around it.

This repository holds the finished **Proof of Concept** ([`docs/poc-plan.md`](docs/poc-plan.md)) and the **core platform** growing out of it. Start with [`docs/core/core-plan.md`](docs/core/core-plan.md).

- Core plan: [`core-plan`](docs/core/core-plan.md), [`future ideas`](docs/core/future-ideas.md), [`AI staff`](docs/core/agents.md), [`questions for counsel`](docs/core/licensing-questions.md)
- Design system: [`docs/design-system.md`](docs/design-system.md), live at `/design`
- Research: [`docs/research/market-and-competitors.md`](docs/research/market-and-competitors.md)
- Compliance working docs: [`docs/compliance/`](docs/compliance)
- Architecture decisions: [`docs/adr/`](docs/adr)
- Glossary: [`docs/glossary.md`](docs/glossary.md)
- Delivery tracker (stories, tasks, tests, gaps, deployments, dashboard): [`docs/tracker/`](docs/tracker/README.md)

All data is synthetic. AI runs on a free built-in mock unless `AI_PROVIDER=claude` is set. Integrations are sandboxed mocks.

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
- **Core release 1** (policy versions, ledger with funds, decisions and evidence, AI staff, public book check): done, see `docs/core/core-plan.md`.
- **Core release 2** (instalments, mid-term changes, refunds, reserves, approval limits, four more AI workers, signed photos, wording from rules, claims opened by a hospital admission): done, see `docs/core/core-plan.md`.
- **Core release 3** (month close, bank matching, reinsurance, regulator returns, price test on past customers, stress test, five more AI workers): done, see `docs/core/core-plan.md`. 
- **Core release 4** (money to mobile wallets, flood and earthquake cover that pays when a line is crossed, reinsurance above a limit, a Bangla phone line, rewards switched off): done in the sandbox, see `docs/core/core-plan.md`. Release 5 waits for a go-ahead.
