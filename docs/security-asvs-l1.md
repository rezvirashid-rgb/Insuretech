# Security checklist (OWASP ASVS L1, POC level)

Status: **self-assessed, not independently tested.** An external penetration test is an MVP gate.

| Area | Control | Status |
|---|---|---|
| Authentication | Mobile OTP with throttling and lockout; short-lived JWT; rotating refresh tokens; demo fixed OTP only with `DEMO_MODE` | Done |
| Session | Tokens in memory/session storage, no cookies (no CSRF surface) | Done |
| Access control | Role + org + relationship scope; Postgres RLS (`FORCE`) for tenants; cross-tenant, hospital and partner scope tests | Done |
| Input validation | zod on every body; unknown keys rejected where strict | Done |
| Output / headers | `nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`; `X-Powered-By` removed | Done |
| Secrets | `.env` ignored; `.env.example` only; API keys and webhook secrets generated server-side, API keys hashed at rest; secret scan of tracked files clean | Done |
| Cryptography | HMAC-SHA256 webhooks and payment callbacks; constant-time comparisons; hash-chained audit | Done |
| Logging | Correlation IDs; append-only audit; bypass of RLS is logged with a reason | Done |
| Rate limiting | `/v1/auth` 60/min, `/partner` 300/min per client (off only in demo/test via `RATE_LIMIT=off`) | Done |
| Uploads | Hash-referenced evidence only in the POC (no binary storage yet) | MVP: sniffing, size limits, AV scan |
| Field encryption | NID and health data stored in clear in the POC database (synthetic) | MVP: envelope encryption |
| TLS | Terminated by the hosting layer | MVP |
| Dependencies | `pnpm audit --prod`: 7 findings (5 high, 2 moderate), all transitive: `postcss` via Next, `zod` below 4.6.6, `effect` and `deepmerge-ts` via the Prisma CLI | Open: upgrade Next, zod and Prisma before any pilot |

Data protection: synthetic data only; offshore AI processing and hosting need counsel's view under the Personal Data Protection Ordinance (see `docs/compliance/legal-questions.md`).
