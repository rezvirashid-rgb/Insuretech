import { Body, ConflictException, Controller, Get, HttpCode, Injectable, Module, NotFoundException, ForbiddenException, Param, ParseUUIDPipe, Post, type OnModuleInit } from '@nestjs/common';
import { z } from 'zod';
import { credit, debit, entry } from '@rokkhok/kernel';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import { Auth, CorrelationId, RequireTenant, Roles, type AuthContext } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { dhakaDate } from '../billing/helpers';
import { ACCOUNTS as A } from '../ledger/chart';
import { LedgerService } from '../ledger/ledger.service';
import { RecordsService } from '../ledger/records.service';
import { settingAt } from '../ledger/settings';
import { PayoutService, type Paid, type Sms } from '../payouts/payout.service';
import { PayoutsModule } from '../payouts/payouts.module';

export const ACTIONS = ['GOODS_RAISED', 'HEALTH_CHECK', 'CLAIM_FREE'] as const;
const ask = z.object({ action: z.enum(ACTIONS), proof: z.string().trim().min(10).max(500) });
const decide = z.object({ approve: z.boolean(), note: z.string().trim().min(10).max(500) });

/**
 * A small payment for lowering a risk (ADR-027): goods raised before a flood, a health check, a year without a claim.
 * One person checks the proof, another releases. Never a discount, and not taking part changes nothing.
 */
@Injectable()
export class RewardService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService, private readonly clock: ClockService, private readonly audit: AuditService, private readonly records: RecordsService, private readonly ledger: LedgerService, private readonly payouts: PayoutService) {}
  onModuleInit() { this.payouts.whenPaid('reward', (tx, p) => this.paid(tx, p)); }

  private async rules(tx: Tx, tenantId: string, now: Date) { return (await settingAt(tx, tenantId, 'REWARDS', now))?.value ?? null; }
  /** The customer's own insurer: the one of their newest policy. */
  private async party(tx: Tx, a: AuthContext) {
    const party = await tx.party.findUnique({ where: { userId: a.userId } });
    const policy = party && (await tx.policy.findFirst({ where: { partyId: party.id, status: 'IN_FORCE' }, orderBy: { startsAt: 'desc' }, select: { tenantId: true } }));
    return party && policy ? { id: party.id, tenantId: policy.tenantId } : null;
  }
  async mine(a: AuthContext) {
    const now = await this.clock.now();
    return this.prisma.withSystem('my rewards', async (tx) => {
      const p = await this.party(tx, a), rules = p && (await this.rules(tx, p.tenantId, now));
      if (!p || !rules?.on) return { on: false, perRewardPaisa: 0, claims: [] };
      const rows = await tx.rewardClaim.findMany({ where: { partyId: p.id }, orderBy: { createdAt: 'desc' } });
      return { on: true, perRewardPaisa: rules.perRewardPaisa, claims: rows.map((r) => ({ action: r.action, year: r.year, status: r.status, amountPaisa: r.amountPaisa === null ? null : Number(r.amountPaisa) })) };
    });
  }
  async ask(a: AuthContext, o: z.infer<typeof ask>) {
    const now = await this.clock.now();
    return this.prisma.withSystem('ask reward', async (tx) => {
      const p = await this.party(tx, a);
      if (!p || !(await this.rules(tx, p.tenantId, now))?.on) throw new ConflictException('Rewards are not offered now');
      const year = Number(dhakaDate(now).slice(0, 4));
      if (await tx.rewardClaim.count({ where: { partyId: p.id, action: o.action, year } })) throw new ConflictException('You have already asked for this one this year');
      const r = await tx.rewardClaim.create({ data: { tenantId: p.tenantId, partyId: p.id, action: o.action, year, proof: o.proof, status: 'ASKED', createdAt: now } });
      return { id: r.id, status: r.status };
    });
  }
  async list(tenantId: string) {
    const now = await this.clock.now(tenantId);
    return this.prisma.withTenant(tenantId, async (tx) => {
      const rows = await tx.rewardClaim.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }), names = new Map((await tx.party.findMany({ where: { id: { in: rows.map((r) => r.partyId) } } })).map((p) => [p.id, p.fullName]));
      return { rules: await this.rules(tx, tenantId, now), claims: rows.map((r) => ({ id: r.id, name: names.get(r.partyId) ?? '', action: r.action, proof: r.proof, status: r.status, amountPaisa: r.amountPaisa === null ? null : Number(r.amountPaisa), note: r.note, decidedByUserId: r.decidedByUserId })) };
    });
  }
  private async locked(tx: Tx, tenantId: string, id: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId + 'rewards'}))`;
    const r = await tx.rewardClaim.findUnique({ where: { id } });
    if (!r) throw new NotFoundException('Request not found');
    return r;
  }
  async decide(a: AuthContext, cid: string, id: string, o: z.infer<typeof decide>) {
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const r = await this.locked(tx, a.tenantId!, id);
      if (r.status !== 'ASKED') throw new ConflictException(`Request is ${r.status}`);
      const rules = await this.rules(tx, a.tenantId!, now);
      if (o.approve) {
        if (!rules?.on) throw new ConflictException('Rewards are switched off');
        const used = Number((await tx.rewardClaim.aggregate({ where: { year: r.year, status: { in: ['APPROVED', 'RELEASED', 'PAID'] } }, _sum: { amountPaisa: true } }))._sum.amountPaisa ?? 0);
        if (used + rules.perRewardPaisa > rules.perYearPaisa) throw new ConflictException('This year’s reward budget is used up');
      }
      const status = o.approve ? 'APPROVED' : 'REFUSED';
      await tx.rewardClaim.update({ where: { id }, data: { status, amountPaisa: o.approve ? BigInt(rules!.perRewardPaisa) : null, note: o.note, decidedByUserId: a.userId, decidedAt: now } });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: `reward.${status.toLowerCase()}`, entityType: 'reward_claim', entityId: id, reason: o.note, correlationId: cid });
      return { id, status };
    });
  }
  async release(a: AuthContext, cid: string, id: string) {
    const now = await this.clock.now(a.tenantId);
    const payoutId = await this.prisma.withTenant(a.tenantId!, async (tx) => {
      const r = await this.locked(tx, a.tenantId!, id);
      if (r.status !== 'APPROVED') throw new ConflictException(`Request is ${r.status}`);
      if (r.decidedByUserId === a.userId) throw new ForbiddenException('The releaser must differ from the person who approved');
      const party = await tx.party.findUniqueOrThrow({ where: { id: r.partyId } }), amount = Number(r.amountPaisa);
      const d = await this.records.decide(tx, { tenantId: r.tenantId, kind: 'PAYMENT_RELEASE', subjectType: 'reward_claim', subjectId: id, outcome: 'RELEASED', by: { type: 'PERSON', userId: a.userId, authority: 'FINANCE_CHECKER' }, amountPaisa: amount, at: now });
      await tx.rewardClaim.update({ where: { id }, data: { status: 'RELEASED', releasedByUserId: a.userId } });
      return (await this.payouts.create(tx, { tenantId: r.tenantId, source: { type: 'reward', id }, amountPaisa: amount, title: 'Reward', decisionId: d.id, at: now, partyId: party.id, payeeName: party.fullName })).id;
    });
    await this.payouts.send(a.tenantId!, payoutId, cid);
    return { id, status: 'RELEASED' };
  }
  private async paid(tx: Tx, p: Paid): Promise<Sms | null> {
    const r = await tx.rewardClaim.update({ where: { id: p.sourceId }, data: { status: 'PAID', providerRef: p.reference, paidAt: p.at } });
    await this.ledger.post(tx, { tenantId: p.tenantId, kind: 'REWARD_PAID', at: p.at, description: 'Reward for lowering a risk', source: { type: 'reward_claim', id: r.id }, businessLine: 'COMPANY', correlationId: p.cid,
      lines: entry(debit(A.OTHER_COSTS, p.amountPaisa, 'SHAREHOLDERS'), credit(A.CASH, p.amountPaisa, 'SHAREHOLDERS')) });
    const party = await tx.party.findUnique({ where: { id: r.partyId } });
    return party?.mobile ? { to: party.mobile, kind: 'REWARD_PAID', body: `Rokkhok: your reward has arrived. আপনার পুরস্কার পৌঁছে গেছে।` } : null;
  }
}

@Controller('v1/me/rewards')
class MyRewardsController {
  constructor(private readonly svc: RewardService) {}
  @Get() @Roles('CUSTOMER') mine(@Auth() a: AuthContext) { return this.svc.mine(a); }
  @Post() @Roles('CUSTOMER') ask(@Auth() a: AuthContext, @Body(new ZodPipe(ask)) b: z.infer<typeof ask>) { return this.svc.ask(a, b); }
}
@Controller('v1/tenant/rewards')
@RequireTenant()
class RewardsController {
  constructor(private readonly svc: RewardService) {}
  @Get() @Roles('CLAIMS_MANAGER', 'FINANCE_CHECKER', 'EXECUTIVE', 'COMPLIANCE') list(@Auth() a: AuthContext) { return this.svc.list(a.tenantId!); }
  @Post(':id/decide') @HttpCode(200) @Roles('CLAIMS_MANAGER', 'EXECUTIVE') decide(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(decide)) b: z.infer<typeof decide>) { return this.svc.decide(a, c, id, b); }
  @Post(':id/release') @HttpCode(200) @Roles('FINANCE_CHECKER') release(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', ParseUUIDPipe) id: string) { return this.svc.release(a, c, id); }
}
@Module({ imports: [PayoutsModule], controllers: [MyRewardsController, RewardsController], providers: [RewardService] })
export class RewardsModule {}
