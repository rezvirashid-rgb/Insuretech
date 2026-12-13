# Phase 1: Foundation (status)

Goal (from the plan): a persona logs in by OTP and lands in a role-scoped shell; the cross-tenant test suite passes.

## What exists

| Area | Where | Notes |
|---|---|---|
| Monorepo | `package.json`, `pnpm-workspace.yaml`, `turbo.json` | pnpm + Turborepo, Node 22, TypeScript strict |
| Shared package | `packages/shared` | Money (integer paisa), BD mobile normalisation, roles/portals, EN/BN strings |
| Schema | `apps/api/prisma/schema.prisma` + `migrations/` | Tenancy, identity, UCID party, audit, outbox, idempotency, clock, mock SMS |
| Row-level security | migration `..._init/migration.sql` | RLS **enabled and forced** on 7 tables; runtime role `rokkhok_app` is not superuser and cannot bypass RLS |
| Tenancy access | `platform/prisma/prisma.service.ts` | `withTenant` (RLS) and `withSystem` (logged bypass) |
| Auth | `modules/auth` | OTP (hashed, 5 min expiry, 5-attempt lockout, 3 requests / 10 min / mobile), 15-min JWT, rotating refresh tokens with reuse detection, membership switching |
| Access control | `platform/http` | Global guard loads the live membership every request (revocation is immediate); `@Roles`, `@RequireTenant` |
| Audit | `platform/audit` | Append-only, hash-chained per tenant; DB trigger blocks update/delete; verify endpoint; sensitive fields redacted |
| Idempotency | `platform/idempotency` | `Idempotency-Key` replay on POST; 422 on payload mismatch; 409 while in flight |
| Outbox | `platform/outbox` | Written in the same transaction as the change; in-process dispatcher, at-least-once |
| Business clock | `platform/clock` | Per-tenant/global offset for demo time travel |
| Demo Director (partial) | `modules/demo` | Personas, login-as, fake-phone SMS feed, clock advance/reset. 404 unless `DEMO_MODE=true` |
| Seed | `apps/api/prisma/seed.ts` | 2 insurers, shared partners, 21 fictional personas, one UCID linked to both insurers |
| Web shell | `apps/web` | Login (OTP), persona switcher, fake phone panel, BN/EN toggle, role-scoped portal |
| CI | `.github/workflows/ci.yml` | Postgres 16 service, runtime role, migrate, typecheck, test, build |

## How to run locally

```bash
cp .env.example .env
docker compose -f infra/docker-compose.yml up -d      # postgres + redis (+ minio, mailpit for later phases)
pnpm install
pnpm --filter @rokkhok/shared build
pnpm db:migrate && pnpm db:seed
pnpm --filter @rokkhok/api build && pnpm --filter @rokkhok/api start     # API on :4000
pnpm --filter @rokkhok/web dev                                            # web on :3000
```

Tests need Postgres with roles `rokkhok` (owner) and `rokkhok_app` (runtime) and a `rokkhok_test` database; `infra/init-db.sql` creates them. Then `pnpm test`.

## Verification actually performed

- `pnpm typecheck`, `pnpm test`, `pnpm build` via Turborepo: shared 6/6, API 33/33 passing (repeatable; test DB is reset each run).
- Migrations apply to an empty database; RLS confirmed enabled and forced on all 7 tables.
- Browser run (Playwright, `e2e/phase1.cjs`): OTP login, wrong-OTP rejection, Alpha vs Beta isolation, same UCID at both insurers, hospital desk sees no insurer data, BN toggle, session persistence, logout redirect. The only failed request in the run was the deliberate wrong-OTP 401.
- Bugs found and fixed along the way: DI wiring of `TokenService`; failed OTP attempts rolling back with the throwing transaction (lockout would never have triggered); demo phone panel not finding SMS for locally formatted numbers; seeded UCID format.

## Known gaps and shortcuts (deliberate for Phase 1, tracked for later)

1. **BullMQ is not wired yet.** The outbox uses an in-process poller. Redis is provisioned but unused until a phase needs delayed jobs (renewals, SLA timers).
2. **`docker-compose.yml` and the GitHub Actions workflow have not been run.** This environment has no Docker daemon. The same steps were run by hand against local Postgres; CI will be the first real execution.
3. **ABAC scope is stored but not enforced.** `membership.scope` (e.g. hospital id) exists, but no endpoint uses it until the hospital/garage flows in Phase 4/5. Today's enforcement is role + tenant (RLS).
4. **`party` is global (no RLS) by design** (UCID is universal). Reuse of a UCID by mobile across insurers is allowed now; the consent ledger that governs cross-insurer visibility lands in Phase 3.
5. **Shared organisations (hospitals, garages, banks) are visible to every tenant.** Per-insurer network membership comes with the partner registry.
6. **Tokens are kept in `sessionStorage`** (POC only); the MVP moves to httpOnly cookies.
7. **Only headline strings are translated** (EN/BN). Nav items and table headers are English; full copy comes with each feature.
8. **In-memory IP rate limiter** on `/v1/auth`; replace with a Redis-backed limiter in the MVP. The per-mobile OTP limit is database-backed.
9. **No refresh flow in the web app yet** (access tokens last 15 minutes; the API supports refresh).
10. **Real SMS/NID/regulator adapters do not exist**; only the SMS port with a mock adapter.
