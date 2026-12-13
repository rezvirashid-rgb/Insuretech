# ADR-002: Multi-tenancy with Postgres row-level security

Status: Accepted (POC)

## Context
Each insurer needs isolated data, configuration and permissions. Retrofitting tenancy is expensive.

## Decision
Every tenant-owned table carries tenant_id. RLS policies use a per-transaction setting (app.tenant_id) applied by a Prisma client extension. An app-level guard and automated cross-tenant tests back it up.

## Consequences
Isolation holds even if application code forgets a filter. Cross-tenant reads (regulator demo, platform admin) use explicit, audited bypass roles.
