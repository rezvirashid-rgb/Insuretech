import { ClimateService } from '../climate/climate.service';
import { ConflictException, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { dayOf } from '@rokkhok/kernel';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { BillingService } from '../billing/billing.service';
import { ChallengerService } from '../agents/challenger.service';
import { ChecksService } from '../compliance/checks.service';
import { BankService } from '../finance/bank.service';
import { CloseService } from '../finance/close.service';
import { FingerprintService } from '../ledger/fingerprint.service';
import { LedgerService } from '../ledger/ledger.service';
import { CessionService } from '../reinsurance/cession.service';

const HOUR = 3600000, STUCK = 10 * 60000;
export interface NightStep { step: string; ok: boolean; result?: unknown; error?: string }
export interface NightException { code: string; count: number; link: string; text?: string }

/**
 * The self-closing insurer (idea 18, ADR-019). Once a day has ended every routine job runs in a fixed order. A step
 * that fails is reported and never hides the others. People get the exceptions, not the routine. It never closes a month.
 */
@Injectable()
export class NightService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Night');
  private timer?: NodeJS.Timeout;
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly clock: ClockService, private readonly billing: BillingService, private readonly bank: BankService, private readonly cessions: CessionService, private readonly ledger: LedgerService, private readonly checks: ChecksService, private readonly seals: FingerprintService, private readonly close: CloseService, private readonly challenger: ChallengerService, private readonly climate: ClimateService) {}

  onModuleInit() {
    if (process.env.OUTBOX_POLL === 'off') return;
    this.timer = setInterval(() => void this.tick().catch((e) => this.log.error(e)), HOUR);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  /** Hourly: runs every insurer whose last finished day has not been worked through. Days missed by an outage are covered by one run. */
  async tick() {
    const tenants = await this.prisma.withSystem('nightly run', (tx) => tx.tenant.findMany({ where: { status: 'ACTIVE' }, select: { id: true } }));
    for (const t of tenants) {
      const day = dayOf(new Date((await this.clock.now(t.id)).getTime() - 24 * HOUR));
      if (await this.prisma.withTenant(t.id, (tx) => tx.nightRun.count({ where: { day: { gte: day } } }))) continue;
      await this.run(t.id).catch((e) => this.log.error(`${t.id}: ${(e as Error).message}`));
    }
  }

  async run(tenantId: string, by?: { userId: string; orgId: string }) {
    const now = await this.clock.now(tenantId), day = dayOf(new Date(now.getTime() - 24 * HOUR)), cid = randomUUID();
    const row = await this.prisma.withTenant(tenantId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId}))`;
      const busy = await tx.nightRun.findFirst({ where: { status: 'RUNNING' } });
      if (busy && Math.abs(now.getTime() - busy.startedAt.getTime()) < STUCK) throw new ConflictException('The nightly run is already working');
      if (busy) await tx.nightRun.update({ where: { id: busy.id }, data: { status: 'STOPPED', finishedAt: now } });
      const data = { status: 'RUNNING', startedAt: now, finishedAt: null, startedByUserId: by?.userId ?? null, steps: [], exceptions: [] };
      return tx.nightRun.upsert({ where: { tenantId_day: { tenantId, day } }, create: { tenantId, day, ...data }, update: { ...data, attempt: { increment: 1 } } });
    });
    const steps: NightStep[] = [];
    for (const [step, job] of this.jobs(tenantId, cid, by?.userId)) {
      try { steps.push({ step, ok: true, result: await job() }); } catch (e) { this.log.error(`${step}: ${(e as Error).message}`); steps.push({ step, ok: false, error: (e as Error).message.slice(0, 300) }); }
    }
    const exceptions = await this.exceptions(tenantId, steps);
    return this.prisma.withTenant(tenantId, async (tx) => {
      const u = await tx.nightRun.update({ where: { id: row.id }, data: { status: steps.every((s) => s.ok) ? 'DONE' : 'PARTLY_FAILED', steps: steps as unknown as Prisma.InputJsonValue, exceptions: exceptions as unknown as Prisma.InputJsonValue, finishedAt: await this.clock.now(tenantId) } });
      await this.audit.record(tx, { tenantId, actorUserId: by?.userId, actorOrgId: by?.orgId, action: 'night.finished', entityType: 'night_run', entityId: u.id, after: { day, status: u.status, exceptions: exceptions.length }, correlationId: cid });
      return u;
    });
  }

  private jobs(tenantId: string, cid: string, userId?: string): [string, () => Promise<unknown>][] {
    return [
      ['MEASUREMENTS', async () => this.climate.refresh(await this.clock.now(tenantId))],
      ['BILLING', () => this.billing.run(tenantId, cid, userId)],
      ['BANK', () => this.bank.run(tenantId)],
      ['REINSURANCE', () => this.cessions.run(tenantId, cid)],
      ['CHECKS', async () => { const c = await this.prisma.withTenant(tenantId, (tx) => this.ledger.checksIn(tx)); return { checks: c.length, failed: c.filter((x) => !x.ok).map((x) => x.name) }; }],
      ['COMPLIANCE', () => this.checks.run(tenantId)],
      ['CHALLENGE', () => this.challenger.run(tenantId, cid, userId)],
      ['SEAL', () => this.seals.seal(tenantId)],
    ];
  }

  private async exceptions(tenantId: string, steps: NightStep[]): Promise<NightException[]> {
    const out: NightException[] = steps.filter((s) => !s.ok).map((s) => ({ code: 'STEP_FAILED', count: 1, link: '/portal/night', text: `${s.step}: ${s.error}` }));
    const put = (code: string, count: number, link: string) => { if (count) out.push({ code, count, link }); };
    const bank = await this.bank.overview(tenantId), closing = await this.close.overview(tenantId);
    put('BANK_LINES_OPEN', bank.counts.OPEN ?? 0, '/portal/bank'); put('NOT_AT_BANK', bank.missingCount, '/portal/bank');
    await this.prisma.withTenant(tenantId, async (tx) => {
      put('CHECKS_FAIL', (await this.ledger.checksIn(tx)).filter((c) => !c.ok).length, '/portal/ledger');
      put('COMPLIANCE_OPEN', await tx.complianceFinding.count({ where: { resolvedAt: null } }), '/portal/returns');
      put('PAYOUTS_STUCK', await tx.payout.count({ where: { OR: [{ status: { in: ['FAILED', 'UNCLEAR'] } }, { status: 'READY', hold: { not: null } }] } }), '/portal/payouts');
      put('EVENTS_WAITING', await tx.climateEvent.count({ where: { status: { not: 'SIGNED' } } }), '/portal/climate');
      put('HELP_WAITING', await tx.climateHelp.count({ where: { status: { in: ['ASKED', 'GIVEN'] } } }), '/portal/climate');
      put('RIVERS_SILENT', await this.climate.silent(tx, tenantId, await this.clock.now(tenantId)), '/portal/climate');
      put('JOURNALS_WAITING', await tx.journalRequest.count({ where: { status: 'PROPOSED' } }), '/portal/bank');
      put('RULES_WAITING', await tx.datedSetting.count({ where: { status: 'PROPOSED' } }), '/portal/close');
      put('CHALLENGER_DISAGREES', await tx.challenge.count({ where: { verdict: 'DISAGREE', reviewedAt: null } }), '/portal/agents');
    });
    if (closing.ready) out.push({ code: 'MONTH_READY', count: 1, link: '/portal/close', text: closing.next! });
    return out;
  }

  async list(tenantId: string) { return this.prisma.withTenant(tenantId, (tx) => tx.nightRun.findMany({ orderBy: { day: 'desc' }, take: 14 })); }
}
