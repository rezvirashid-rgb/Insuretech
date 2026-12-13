import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

export type Tx = Prisma.TransactionClient;

/**
 * Runtime Prisma client. Connects as the non-superuser `rokkhok_app` role so Postgres
 * row-level security always applies (ADR-002). All data access goes through one of:
 *  - withTenant: scoped to a single insurer (RLS enforced)
 *  - withSystem: explicit, logged bypass for auth bootstrap, platform admin and demo tooling
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('PrismaService');

  constructor() {
    super({ datasourceUrl: process.env.DATABASE_URL });
  }
  async onModuleInit() { await this.$connect(); }
  async onModuleDestroy() { await this.$disconnect(); }

  withTenant<T>(tenantId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    if (!/^[0-9a-f-]{36}$/i.test(tenantId)) throw new Error('Invalid tenant id');
    return this.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
        return fn(tx);
      },
      { timeout: 15000 },
    );
  }

  withSystem<T>(reason: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    this.log.debug(`RLS bypass: ${reason}`);
    return this.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.bypass', 'on', true)`;
        return fn(tx);
      },
      { timeout: 15000 },
    );
  }

  /** Tenant scope when the caller has one, otherwise the platform/system scope. */
  withScope<T>(tenantId: string | null | undefined, reason: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
    return tenantId ? this.withTenant(tenantId, fn) : this.withSystem(reason, fn);
  }
}
