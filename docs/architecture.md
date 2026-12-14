# Architecture one-pager

**Shape.** A TypeScript modular monolith: NestJS API (modules: auth, tenant, products, purchase, claims, distribution, integration, partner, demo), Next.js web app (portals per role), PostgreSQL 16 with row-level security, Redis. Packages: `shared` (types, money), `rules` (safe expression and decision-table engine with traces), `product-schemas` (per-line product definitions and seeds).

**Principles.** Tenant isolation in the database (RLS, runtime role without bypass); configuration over code (products, rating, authority matrix, commission rules are versioned data); the insurer decides (no payout without an approval recorded against an authority limit; maker-checker on release); money is integer paisa; every material action is audited in a hash-chained append-only log; integrations are ports with mock adapters; events go through a transactional outbox.

**Two operating models.**
- *System of record* (Alpha): Rokkhok's core holds policy, billing and claims.
- *System of engagement* (Beta): Rokkhok runs the journeys and keeps a shadow record; `CoreSystemPort` → `LegacyCoreAdapter` pushes issued policies and claims to the insurer's core with idempotency keys, backoff, ID mapping and reconciliation.

**Edges.** Partner API (`/partner/v1`, API keys, signed webhooks) for embedded distribution; hospital, garage and surveyor portals; regulator read-only portal; regulatory export.

**Not in the POC.** Real payments, NID gateway, IIMS, SMS, production hosting, field encryption, BullMQ dead-letter queues, reinsurance and ledger.
