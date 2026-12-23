import { BadRequestException, Body, ConflictException, Controller, Get, HttpCode, Injectable, Logger, Module, NotFoundException, OnModuleDestroy, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { Worker } from 'node:worker_threads';
import type { Prisma } from '@prisma/client';
import { validateDefinition } from '@rokkhok/product-schemas';
import { LIMITS, SCENARIOS, WORKER_FILE, type TwinInput, type TwinResult } from '@rokkhok/twin';
import { z } from 'zod';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import { Auth, CorrelationId, RequireTenant, Roles, type AuthContext } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { settingAt } from '../ledger/settings';

const LIMIT_MS = 60_000;
const start = z.object({ scenario: z.enum(SCENARIOS), seed: z.number().int().min(1).max(1_000_000).default(7), households: z.number().int().min(100).max(LIMITS.households).default(5000), years: z.number().int().min(1).max(LIMITS.years).default(20) });
type Start = z.output<typeof start>;

/**
 * Bangladesh in a box (idea 15, ADR-021). Runs in its own thread, so customers never wait for it. Only totals are kept,
 * and nothing here can be used to publish a price: publishing asks for a replay over real history.
 */
@Injectable()
export class TwinService implements OnModuleDestroy {
  private readonly log = new Logger('Twin');
  private readonly running = new Map<string, Worker>();
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly clock: ClockService) {}
  async onModuleDestroy() { await Promise.all([...this.running.values()].map((w) => w.terminate())); }

  async start(a: AuthContext, cid: string, b: Start) {
    const tenantId = a.tenantId!, now = await this.clock.now(tenantId);
    const { row, input } = await this.prisma.withTenant(tenantId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId + 'twin'}))`;
      // A run left over from a restart can never finish; one that is really working is known to this process.
      for (const old of await tx.simulation.findMany({ where: { status: 'RUNNING' } })) {
        if (this.running.has(old.id) || Date.now() - old.createdAt.getTime() < LIMIT_MS) throw new ConflictException('A simulation is already running');
        await tx.simulation.update({ where: { id: old.id }, data: { status: 'FAILED', error: 'Interrupted', finishedAt: new Date() } });
      }
      const live = await tx.productVersion.findMany({ where: { status: 'LIVE' } }), products = live.map((v) => validateDefinition(v.definition)).flatMap((r) => (r.ok ? [r.definition] : []));
      if (!products.some((p) => p.line === 'HEALTH' || p.line === 'MOTOR')) throw new BadRequestException('No live health or motor product to simulate');
      const treaty = (await settingAt(tx, tenantId, 'TREATY', now))?.value;
      const input: TwinInput = { ...b, products, treaty: { cedeBps: treaty?.lines ?? {}, commissionBps: treaty?.commissionBps ?? 0 } };
      const row = await tx.simulation.create({ data: { tenantId, scenario: b.scenario, seed: b.seed, params: { households: b.households, years: b.years, treaty: input.treaty, products: products.map((p) => p.code) } as Prisma.InputJsonValue, status: 'RUNNING', createdByUserId: a.userId } });
      await this.audit.record(tx, { tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'twin.started', entityType: 'simulation', entityId: row.id, after: b, correlationId: cid });
      return { row, input };
    });
    void this.work(tenantId, row.id, input);
    return row;
  }

  private async work(tenantId: string, id: string, input: TwinInput) {
    const done = await new Promise<{ ok: true; result: TwinResult } | { ok: false; error: string }>((resolve) => {
      const w = new Worker(WORKER_FILE, { workerData: input, resourceLimits: { maxOldGenerationSizeMb: 512 } }), t = setTimeout(() => { void w.terminate(); resolve({ ok: false, error: 'Took too long' }); }, LIMIT_MS);
      this.running.set(id, w);
      const end = (r: { ok: true; result: TwinResult } | { ok: false; error: string }) => { clearTimeout(t); resolve(r); };
      w.once('message', end); w.once('error', (e) => end({ ok: false, error: e.message })); w.once('exit', () => end({ ok: false, error: 'Stopped' }));
    });
    try {
      await this.prisma.withTenant(tenantId, (tx) => tx.simulation.update({ where: { id }, data: { status: done.ok ? 'DONE' : 'FAILED', finishedAt: new Date(), ...(done.ok ? { result: done.result as unknown as Prisma.InputJsonValue } : { error: done.error.slice(0, 300) }) } }));
    } catch (e) { this.log.error((e as Error).message); } finally { this.running.delete(id); }
  }

  async list(tenantId: string) { return this.prisma.withTenant(tenantId, (tx) => tx.simulation.findMany({ orderBy: { createdAt: 'desc' }, take: 20, omit: { result: true } })); }
  async get(tenantId: string, id: string) { const r = await this.prisma.withTenant(tenantId, (tx) => tx.simulation.findUnique({ where: { id } })); if (!r) throw new NotFoundException('Simulation not found'); return r; }
}

const PEOPLE = ['EXECUTIVE', 'HEAD_OF_UNDERWRITING', 'PRODUCT_MANAGER', 'FINANCE_MAKER', 'FINANCE_CHECKER', 'INSURER_ADMIN'] as const;
@Controller('v1/tenant/simulations')
@RequireTenant()
export class TwinController {
  constructor(private readonly svc: TwinService) {}
  @Get() @Roles(...PEOPLE) list(@Auth() a: AuthContext) { return this.svc.list(a.tenantId!); }
  @Get(':id') @Roles(...PEOPLE) get(@Auth() a: AuthContext, @Param('id', new ParseUUIDPipe()) id: string) { return this.svc.get(a.tenantId!, id); }
  @Post() @HttpCode(202) @Roles(...PEOPLE) start(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(start)) b: Start) { return this.svc.start(a, c, b); }
}

@Module({ controllers: [TwinController], providers: [TwinService], exports: [TwinService] })
export class TwinModule {}
