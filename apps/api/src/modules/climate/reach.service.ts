import { credit, debit, entry } from '@rokkhok/kernel';
import { ConflictException, ForbiddenException, Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import type { ClimateHelp } from '@prisma/client';
import { SmsPort } from '../../adapters/sms/sms.port';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { ClaimsService } from '../claims/claims.service';
import { MotorLifeService } from '../claims/motor-life.service';
import { ACCOUNTS as A } from '../ledger/chart';
import { LedgerService } from '../ledger/ledger.service';
import { PolicyVersionService } from '../ledger/policy-version.service';
import { RecordsService } from '../ledger/records.service';
import { settingAt } from '../ledger/settings';
import { PayoutService, type Paid, type Sms } from '../payouts/payout.service';
import { ClimateService } from './climate.service';
import { ClimateEventService } from './event.service';

const DAY = 86400000;
const tk = (p: number) => `Tk ${(p / 100).toLocaleString('en-US')}`;

/**
 * Reaching the people an event touched (ADR-025). Health and motor customers in a flooded area are asked whether they
 * had damage; no answer means no claim. A covered family that was hit but got nothing can ask for help.
 */
@Injectable()
export class ClimateReachService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService, private readonly clock: ClockService, private readonly audit: AuditService, private readonly sms: SmsPort,
    private readonly climate: ClimateService, private readonly claims: ClaimsService, private readonly motor: MotorLifeService,
    private readonly ledger: LedgerService, private readonly records: RecordsService, private readonly payouts: PayoutService, private readonly versions: PolicyVersionService, private readonly events: ClimateEventService,
  ) {}
  onModuleInit() { this.payouts.whenPaid('help', (tx, p) => this.paid(tx, p)); this.events.afterRun((t) => this.askThem(t)); }

  /** The flood areas customers can say they live in. */
  private async areas(tx: Tx) {
    const all = (await this.climate.products(tx)).filter((p) => p.def.climate.danger === 'FLOOD').flatMap((p) => p.def.inputs.find((i) => i.key === p.def.climate.areaInput)?.options ?? []);
    return [...new Map(all.map((o) => [String(o.value), o.label])).entries()].map(([code, name]) => ({ code, name }));
  }
  private async party(tx: Tx, a: AuthContext) {
    const p = await tx.party.findUnique({ where: { userId: a.userId } });
    if (!p) throw new NotFoundException('No customer record');
    return p;
  }

  /** Asks each health or motor policy of this insurer in a flooded area once. Safe to run again. */
  async askThem(tenantId: string) {
    const now = await this.clock.now(tenantId);
    const texts = await this.prisma.withTenant(tenantId, async (tx) => {
      const out: { to: string; kind: string; body: string }[] = [];
      for (const e of await tx.climateEvent.findMany({ where: { tenantId, danger: 'FLOOD', openedAt: { gt: new Date(now.getTime() - 30 * DAY), lte: now } } })) {
        const ids = [...(await tx.customerArea.findMany({ where: { area: e.area } })), ...(await tx.climateCover.findMany({ where: { tenantId, area: e.area, status: 'ACTIVE', partyId: { not: null } } }))].map((x) => x.partyId!);
        const policies = await tx.policy.findMany({ where: { tenantId, partyId: { in: ids }, line: { in: ['HEALTH', 'MOTOR'] }, status: 'IN_FORCE' } });
        const asked = new Set((await tx.climateAsk.findMany({ where: { eventId: e.id }, select: { policyId: true } })).map((x) => x.policyId));
        for (const p of policies.filter((x) => !asked.has(x.id))) {
          await tx.climateAsk.create({ data: { tenantId, eventId: e.id, policyId: p.id, partyId: p.partyId!, askedAt: now } });
          const party = await tx.party.findUniqueOrThrow({ where: { id: p.partyId! } });
          if (party.mobile) out.push({ to: party.mobile, kind: 'FLOOD_CHECK', body: `Rokkhok: a flood was measured in your area. If you had damage or fell ill, sign in and tell us; we start your claim on policy ${p.number}. We never ask for your PIN. (synthetic demo)` });
        }
      }
      return out;
    });
    for (const t of texts) await this.sms.send(t);
    return texts.length;
  }

  async mine(a: AuthContext) {
    const now = await this.clock.now();
    return this.prisma.withSystem('my climate questions', async (tx) => {
      const party = await this.party(tx, a);
      const asks = await tx.climateAsk.findMany({ where: { partyId: party.id, answer: null, askedAt: { gt: new Date(now.getTime() - 60 * DAY) } } });
      const policies = new Map((await tx.policy.findMany({ where: { id: { in: asks.map((x) => x.policyId) } } })).map((p) => [p.id, p]));
      const covers = await tx.climateCover.findMany({ where: { partyId: party.id, status: { not: 'HELD' }, startsAt: { lte: now } } });
      const paid = await tx.climatePayment.findMany({ where: { coverId: { in: covers.map((c) => c.id) } } }), help = await tx.climateHelp.findMany({ where: { coverId: { in: covers.map((c) => c.id) } } });
      const areas = await this.areas(tx);
      return {
        areas, area: (await tx.customerArea.findUnique({ where: { partyId: party.id } }))?.area ?? null,
        asks: asks.map((x) => ({ id: x.id, policyNumber: policies.get(x.policyId)!.number, line: policies.get(x.policyId)!.line })),
        covers: covers.map((c) => {
          const h = help.find((x) => x.coverId === c.id), got = paid.filter((x) => x.coverId === c.id).reduce((s, x) => s + Number(x.amountPaisa), 0);
          return { coverId: c.id, policyId: c.policyId, areaName: areas.find((x) => x.code === c.area)?.name ?? { en: c.area }, paidPaisa: got, mayAsk: !got && !h && c.status === 'ACTIVE', help: h ? { status: h.status, amountPaisa: h.amountPaisa === null ? null : Number(h.amountPaisa) } : null };
        }),
      };
    });
  }

  async setArea(a: AuthContext, area: string) {
    const now = await this.clock.now();
    await this.prisma.withSystem('where a customer lives', async (tx) => {
      const party = await this.party(tx, a);
      if (!(await this.areas(tx)).some((x) => x.code === area)) throw new NotFoundException('Unknown area');
      await tx.customerArea.upsert({ where: { partyId: party.id }, create: { partyId: party.id, area, updatedAt: now }, update: { area, updatedAt: now } });
    });
    return { area };
  }

  /** One tap. Yes opens a claim that waits for bills or photos; no is noted and nothing more happens. */
  async answer(a: AuthContext, cid: string, id: string, yes: boolean) {
    const now = await this.clock.now();
    return this.prisma.withSystem('answer flood question', async (tx) => {
      const party = await this.party(tx, a);
      const ask = await tx.climateAsk.findFirst({ where: { id, partyId: party.id } });
      if (!ask) throw new NotFoundException('Question not found');
      if (!(await tx.climateAsk.updateMany({ where: { id, answer: null }, data: { answer: yes ? 'YES' : 'NO', answeredAt: now } })).count) throw new ConflictException('You have answered this already');
      if (!yes) return { claimId: null };
      const pol = await tx.policy.findUniqueOrThrow({ where: { id: ask.policyId } }), e = await tx.climateEvent.findUniqueOrThrow({ where: { id: ask.eventId } });
      const claim = pol.line === 'MOTOR'
        ? await this.motor.reportLoss(tx, a, cid, { policyId: pol.id, lossDate: e.openedAt.toISOString(), description: `Flood damage, event ${e.no}`, photos: [] }, now)
        : await this.claims.insertClaim(tx, { a, cid, policy: pol, kind: 'REIMBURSEMENT', lines: [], findings: [], details: { foundBy: e.id }, roles: [], status: 'INTIMATED', lossDate: e.openedAt, diagnosis: `Flood, event ${e.no}`, now });
      await tx.climateAsk.update({ where: { id }, data: { claimId: claim.id } });
      return { claimId: claim.id, claimNo: claim.claimNo };
    });
  }

  // ---- the help fund ----
  private async request(tx: Tx, cover: { id: string; tenantId: string; area: string; status: string; startsAt: Date; partyId: string | null; policyId: string }, story: string, now: Date, a: AuthContext, cid: string) {
    if (cover.status !== 'ACTIVE' || cover.startsAt > now) throw new ConflictException('This cover has not started');
    if (await tx.climatePayment.count({ where: { coverId: cover.id } })) throw new ConflictException('This family has been paid for this cover');
    if (await tx.climateHelp.count({ where: { coverId: cover.id } })) throw new ConflictException('Help was already asked for this cover');
    const h = await tx.climateHelp.create({ data: { tenantId: cover.tenantId, partyId: cover.partyId, coverId: cover.id, area: cover.area, story, createdAt: now } });
    await this.audit.record(tx, { tenantId: cover.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'climate.help_asked', entityType: 'climate_help', entityId: h.id, correlationId: cid });
    return { id: h.id, status: h.status };
  }
  async askMine(a: AuthContext, cid: string, coverId: string, story: string) {
    const now = await this.clock.now();
    return this.prisma.withSystem('ask for help', async (tx) => {
      const party = await this.party(tx, a), c = await tx.climateCover.findFirst({ where: { id: coverId, partyId: party.id } });
      if (!c) throw new NotFoundException('Cover not found');
      return this.request(tx, c, story, now, a, cid);
    });
  }
  /** An organisation asks for a family on its own list, who may have no way to sign in. */
  async askForFamily(a: AuthContext, cid: string, policyId: string, memberNo: string, story: string) {
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const c = (await tx.policy.count({ where: { id: policyId, groupOrgId: a.orgId } })) ? await tx.climateCover.findFirst({ where: { policyId, memberNo } }) : null;
      if (!c) throw new NotFoundException('Family not found on your list');
      return this.request(tx, c, story, now, a, cid);
    });
  }

  private async budget(tx: Tx, tenantId: string, now: Date) {
    const fund = (await settingAt(tx, tenantId, 'HELP_FUND', now))?.value ?? null, year = new Date(`${now.toISOString().slice(0, 4)}-01-01T00:00:00+06:00`);
    const used = Number((await tx.climateHelp.aggregate({ where: { tenantId, status: { in: ['GIVEN', 'RELEASED', 'PAID'] }, decidedAt: { gte: year } }, _sum: { amountPaisa: true } }))._sum.amountPaisa ?? 0);
    return { fund, used };
  }
  async list(a: AuthContext) {
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const rows = await tx.climateHelp.findMany({ where: { tenantId: a.tenantId! }, orderBy: { createdAt: 'desc' }, take: 100 });
      const covers = new Map((await tx.climateCover.findMany({ where: { id: { in: rows.map((r) => r.coverId) } } })).map((c) => [c.id, c])), b = await this.budget(tx, a.tenantId!, now);
      return { perYearPaisa: b.fund?.perYearPaisa ?? 0, perFamilyPaisa: b.fund?.perFamilyPaisa ?? 0, usedPaisa: b.used,
        requests: rows.map((r) => ({ id: r.id, name: covers.get(r.coverId)!.name, area: r.area, story: r.story, status: r.status, amountPaisa: r.amountPaisa === null ? null : Number(r.amountPaisa), note: r.note, createdAt: r.createdAt, mayRelease: r.status === 'GIVEN' && r.decidedByUserId !== a.userId })) };
    });
  }
  private async locked(tx: Tx, tenantId: string, id: string): Promise<ClimateHelp> {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId + 'help-fund'}))`;
    const h = await tx.climateHelp.findUnique({ where: { id } });
    if (!h) throw new NotFoundException('Request not found');
    return h;
  }
  /** A person decides, inside the yearly budget. */
  async decide(a: AuthContext, cid: string, id: string, o: { give: boolean; amountPaisa?: number; note: string }) {
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const h = await this.locked(tx, a.tenantId!, id);
      if (h.status !== 'ASKED') throw new ConflictException(`Request is ${h.status}`);
      const amount = o.give ? o.amountPaisa ?? 0 : 0;
      if (o.give) {
        const { fund, used } = await this.budget(tx, a.tenantId!, now);
        if (!fund || amount <= 0 || amount > fund.perFamilyPaisa) throw new ConflictException(`One family can get at most ${tk(fund?.perFamilyPaisa ?? 0)}`);
        if (used + amount > fund.perYearPaisa) throw new ConflictException(`Only ${tk(fund.perYearPaisa - used)} of this year's help fund is left`);
      }
      await tx.climateHelp.update({ where: { id }, data: { status: o.give ? 'GIVEN' : 'NOT_GIVEN', amountPaisa: o.give ? BigInt(amount) : null, decidedByUserId: a.userId, decidedAt: now, note: o.note } });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: o.give ? 'climate.help_given' : 'climate.help_refused', entityType: 'climate_help', entityId: id, reason: o.note, after: { paisa: amount }, correlationId: cid });
      return { id, status: o.give ? 'GIVEN' : 'NOT_GIVEN' };
    });
  }
  async release(a: AuthContext, cid: string, id: string) {
    const now = await this.clock.now(a.tenantId);
    const payoutId = await this.prisma.withTenant(a.tenantId!, async (tx) => {
      const h = await this.locked(tx, a.tenantId!, id);
      if (h.status !== 'GIVEN') throw new ConflictException(`Request is ${h.status}`);
      if (h.decidedByUserId === a.userId) throw new ForbiddenException('The releaser must differ from the person who decided');
      const c = await tx.climateCover.findUniqueOrThrow({ where: { id: h.coverId } }), amount = Number(h.amountPaisa);
      const decision = await this.records.decide(tx, { tenantId: h.tenantId, kind: 'PAYMENT_RELEASE', subjectType: 'climate_help', subjectId: id, outcome: 'RELEASED', by: { type: 'PERSON', userId: a.userId, authority: 'FINANCE_CHECKER' }, at: now, amountPaisa: amount });
      await tx.climateHelp.update({ where: { id }, data: { status: 'RELEASED', releasedByUserId: a.userId, releasedAt: now } });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'climate.help_released', entityType: 'climate_help', entityId: id, after: { paisa: amount }, correlationId: cid });
      return (await this.payouts.create(tx, { tenantId: h.tenantId, source: { type: 'help', id }, amountPaisa: amount, title: 'Help after a flood', decisionId: decision.id, at: now, partyId: c.partyId, payeeName: c.name, to: c.walletAccount ? { provider: c.walletProvider!, account: c.walletAccount } : undefined })).id;
    });
    await this.payouts.send(a.tenantId!, payoutId, cid);
    return { id, status: 'RELEASED' };
  }
  /** A gift, not a claim: it is a cost when the money leaves. */
  private async paid(tx: Tx, p: Paid): Promise<Sms | null> {
    const h = await tx.climateHelp.update({ where: { id: p.sourceId }, data: { status: 'PAID', providerRef: p.reference, paidAt: p.at } });
    const cover = await tx.climateCover.findUniqueOrThrow({ where: { id: h.coverId } }), pol = await tx.policy.findUniqueOrThrow({ where: { id: cover.policyId } });
    const m = await this.versions.classify(tx, pol);
    await this.ledger.post(tx, { tenantId: p.tenantId, kind: 'HELP_GIVEN', at: p.at, description: 'Help to a family that was hit and not paid', source: { type: 'climate_help', id: h.id }, policyId: pol.id, businessLine: m.businessLine, cohort: m.cohort, correlationId: p.cid, decisionId: p.decisionId,
      lines: entry(debit(A.OTHER_COSTS, p.amountPaisa, m.fund), credit(A.CASH, p.amountPaisa, m.fund)) });
    const to = cover.mobile ?? (cover.partyId ? (await tx.party.findUnique({ where: { id: cover.partyId } }))?.mobile : null);
    return to ? { to, kind: 'HELP_PAID', body: `Rokkhok: ${tk(p.amountPaisa)} of help is in your wallet. (synthetic demo)` } : null;
  }
}
