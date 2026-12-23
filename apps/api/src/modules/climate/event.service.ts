import { ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { checkTrigger, newest, stagePays } from '@rokkhok/kernel';
import { Prisma, type ClimateCover, type ClimateEvent, type Policy } from '@prisma/client';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { AuthorityService } from '../claims/authority.service';
import { roleSatisfies } from '../claims/rules';
import { LedgerService } from '../ledger/ledger.service';
import { PolicyVersionService } from '../ledger/policy-version.service';
import { RecordsService } from '../ledger/records.service';
import { settingAt } from '../ledger/settings';
import { PayoutService } from '../payouts/payout.service';
import { ClimateService } from './climate.service';
import { asReading, ruleOf, type ClimateProduct } from './terms';

const HOUR = 3600000, DAY = 24 * HOUR, BATCH = 50;
/** Crossings within this long belong to the same event: a flood season, or a quake with its aftershocks. */
const SAME_EVENT = { FLOOD: 120 * DAY, EARTHQUAKE: 72 * HOUR } as const;
export interface Reached { at: string; value: number; used: string[] }
type Product = { id: string; tenantId: string; def: ClimateProduct };

/**
 * From a crossed line to money in a wallet (ADR-025). Code opens the event. Two people sign it once, or, for the first
 * part after an earthquake, a plan two people signed in advance. Every family gets an ordinary claim and payment.
 */
@Injectable()
export class ClimateEventService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('ClimateEvents');
  private timer?: NodeJS.Timeout; private busy = false;
  constructor(
    private readonly prisma: PrismaService, private readonly clock: ClockService, private readonly audit: AuditService, private readonly outbox: OutboxService,
    private readonly climate: ClimateService, private readonly authority: AuthorityService, private readonly ledger: LedgerService,
    private readonly versions: PolicyVersionService, private readonly records: RecordsService, private readonly payouts: PayoutService,
  ) {}
  onModuleInit() {
    this.climate.afterReadings(() => this.run());
    if (process.env.OUTBOX_POLL !== 'off') this.timer = setInterval(() => void this.run().catch((e) => this.log.error(e)), 10_000);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  /** Opens events for crossed lines and pays whatever is allowed and still unpaid. Safe to run again at any time. */
  async run() {
    if (this.busy) return; this.busy = true;
    try {
      const tenants = await this.prisma.withSystem('covered insurers', (tx) => tx.climateCover.findMany({ where: { status: 'ACTIVE' }, distinct: ['tenantId'], select: { tenantId: true } }));
      for (const { tenantId } of tenants) try { await this.detect(tenantId); await this.settleAll(tenantId); for (const f of this.reached) await f(tenantId); } catch (e) { this.log.error(`${tenantId}: ${(e as Error).message}`); }
    } finally { this.busy = false; }
  }

  private reached: ((tenantId: string) => Promise<unknown>)[] = [];
  /** Called for each insurer after events were opened and paid. */
  afterRun(f: (tenantId: string) => Promise<unknown>) { this.reached.push(f); }

  private covered(tenantId: string, danger: string, area: string, at: Date) { return { tenantId, danger, area, status: 'ACTIVE', startsAt: { lte: at }, endsAt: { gt: at } }; }

  async detect(tenantId: string) {
    const now = await this.clock.now(tenantId);
    await this.prisma.withTenant(tenantId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId + 'climate-event'}))`;
      for (const p of await this.climate.products(tx, tenantId)) for (const a of p.def.climate.areas) {
        const readings = (await this.climate.readings(tx, [a.station], now)).map(asReading), stages = p.def.climate.stages;
        const checks = stages.map((s) => checkTrigger(ruleOf(p.def, a.code, s.code), readings, now));
        const top = checks.reduce((m, c, i) => (c.state === 'CROSSED' ? i : m), -1);
        if (top < 0) continue;
        const at = new Date(Math.max(...readings.filter((r) => checks[top].used.includes(r.id)).map((r) => r.at.getTime())));
        const found = await tx.climateEvent.findFirst({ where: { tenantId, danger: p.def.climate.danger, area: a.code, openedAt: { gt: new Date(at.getTime() - SAME_EVENT[p.def.climate.danger]), lte: now } }, orderBy: { openedAt: 'desc' } });
        if (!found && !(await tx.climateCover.count({ where: this.covered(tenantId, p.def.climate.danger, a.code, at) }))) continue;
        const reached = { ...((found?.reached ?? {}) as unknown as Record<string, Reached>) };
        let added = false;
        // A later line crossed means the earlier parts are owed too.
        for (const s of stages.slice(0, top + 1)) if (!reached[s.code]) { reached[s.code] = { at: at.toISOString(), value: checks[top].value!, used: checks[top].used }; added = true; }
        if (!added) continue;
        if (found) await tx.climateEvent.update({ where: { id: found.id }, data: { reached: reached as unknown as Prisma.InputJsonValue } });
        else {
          const no = (await tx.climateEvent.count({ where: { tenantId } })) + 1;
          const e = await tx.climateEvent.create({ data: { tenantId, productVersionId: p.id, danger: p.def.climate.danger, area: a.code, station: a.station, no, openedAt: at, reached: reached as unknown as Prisma.InputJsonValue } });
          await this.audit.record(tx, { tenantId, action: 'climate.line_crossed', entityType: 'climate_event', entityId: e.id, after: { area: a.code, value: checks[top].value, readings: checks[top].used } });
          await this.outbox.emit(tx, { tenantId, type: 'ClimateLineCrossed', payload: { eventId: e.id, area: a.code }, correlationId: e.id });
        }
      }
    });
  }

  /** Stages in product order that were crossed, with what each still owes. */
  private async owed(tx: Tx, e: ClimateEvent, p: Product) {
    const reached = e.reached as unknown as Record<string, Reached>, shares = p.def.climate.stages.map((s) => s.sharePct);
    const out: { code: string; release: string; at: Date; covers: { c: ClimateCover; amount: number }[] }[] = [];
    for (const [i, s] of p.def.climate.stages.entries()) {
      if (!reached[s.code]) continue;
      const at = new Date(reached[s.code].at), covers = await tx.climateCover.findMany({ where: this.covered(e.tenantId, e.danger, e.area, at), orderBy: { id: 'asc' } });
      const paid = new Set((await tx.climatePayment.findMany({ where: { stage: s.code, coverId: { in: covers.map((c) => c.id) } }, select: { coverId: true } })).map((x) => x.coverId));
      out.push({ code: s.code, release: s.release, at, covers: covers.filter((c) => !paid.has(c.id)).map((c) => ({ c, amount: stagePays(Number(c.sumPaisa), shares, i) })) });
    }
    return out;
  }
  private async product(tx: Tx, tenantId: string, versionId: string) {
    const p = (await this.climate.products(tx, tenantId)).find((x) => x.id === versionId);
    if (p) return p;
    throw new ConflictException('The product of this event is no longer on sale; restore it to pay');
  }
  /** The signed plan that may pay now, or why not. */
  private async plan(tx: Tx, tenantId: string, now: Date) {
    const s = await settingAt(tx, tenantId, 'QUAKE_PLAN', now);
    if (!s || s.value.until < now.toISOString().slice(0, 10)) return null;
    const row = await tx.datedSetting.findUniqueOrThrow({ where: { id: s.id } });
    return (await tx.climateStop.count({ where: { tenantId, at: { gte: row.decidedAt! } } })) ? null : { id: s.id, capPaisa: s.value.capPaisa, by: [row.proposedByUserId, row.decidedByUserId!] as const };
  }

  private async settleAll(tenantId: string) {
    const now = await this.clock.now(tenantId);
    const events = await this.prisma.withTenant(tenantId, (tx) => tx.climateEvent.findMany({ where: { tenantId, openedAt: { gt: new Date(now.getTime() - 200 * DAY) } }, orderBy: { no: 'asc' } }));
    for (const e of events) if (e.status === 'SIGNED') await this.pay(tenantId, e.id, { by: [e.confirmedByUserId!, e.signedByUserId!], decisionId: e.decisionId!, planId: null });
    // The earthquake plan is judged on everything it would have to pay at once: either all first parts fit under the cap, or people decide.
    const quakes = events.filter((e) => e.danger === 'EARTHQUAKE' && e.status !== 'SIGNED');
    if (!quakes.length) return;
    const due = await this.prisma.withTenant(tenantId, async (tx) => {
      const plan = await this.plan(tx, tenantId, now);
      if (!plan) return null;
      let paisa = 0; const ids: string[] = [];
      for (const e of quakes) {
        const s = (await this.owed(tx, e, await this.product(tx, tenantId, e.productVersionId))).filter((x) => x.release === 'SIGNED_PLAN');
        const sum = s.reduce((a, x) => a + x.covers.reduce((b, c) => b + c.amount, 0), 0);
        if (sum) { paisa += sum; ids.push(e.id); }
      }
      const used = Number((await tx.climatePayment.aggregate({ where: { tenantId, automatic: true, createdAt: { gt: new Date(now.getTime() - 72 * HOUR) } }, _sum: { amountPaisa: true } }))._sum.amountPaisa ?? 0);
      return used + paisa <= plan.capPaisa ? { plan, ids } : null;
    });
    for (const id of due?.ids ?? []) await this.pay(tenantId, id, { by: due!.plan.by, decisionId: null, planId: due!.plan.id });
  }

  /** In batches, each in its own transaction, so a crash loses nothing and a second run pays nobody twice. */
  private async pay(tenantId: string, eventId: string, auth: { by: readonly [string, string]; decisionId: string | null; planId: string | null }) {
    const automatic = !!auth.planId, ids: string[] = [];
    for (;;) {
      const now = await this.clock.now(tenantId);
      const made = await this.prisma.withTenant(tenantId, async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId + 'climate-pay'}))`;
        const e = await tx.climateEvent.findUniqueOrThrow({ where: { id: eventId } }), p = await this.product(tx, tenantId, e.productVersionId);
        const stage = (await this.owed(tx, e, p)).find((s) => s.covers.length && (!automatic || s.release === 'SIGNED_PLAN'));
        if (!stage) return [];
        const batch = stage.covers.slice(0, BATCH), tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } });
        const policies = new Map((await tx.policy.findMany({ where: { id: { in: batch.map((x) => x.c.policyId) } } })).map((x) => [x.id, x]));
        const total = batch.reduce((a, x) => a + x.amount, 0);
        const decisionId = auth.decisionId ?? (await this.records.decide(tx, { tenantId, kind: 'CLAIM_APPROVAL', subjectType: 'climate_event', subjectId: e.id, outcome: 'APPROVED', by: { type: 'PERSON', userId: auth.by[1], authority: 'SIGNED_QUAKE_PLAN' }, ruleRef: `signed_quake_plan:${auth.planId}`, at: now, amountPaisa: total, reason: 'Paid under the payout plan this person signed in advance' })).id;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId + 'claim-no'}))`;
        let seq = await tx.claim.count({ where: { tenantId } });
        const out: string[] = [];
        for (const { c, amount } of batch) out.push(await this.payOne(tx, { e, c, amount, stage, policy: policies.get(c.policyId)!, claimNo: `CLM-${tenant.code}-${String(++seq).padStart(6, '0')}`, by: auth.by, decisionId, planId: auth.planId, now }));
        await this.audit.record(tx, { tenantId, actorUserId: auth.by[1], action: automatic ? 'climate.paid_by_plan' : 'climate.paid', entityType: 'climate_event', entityId: e.id, after: { stage: stage.code, families: batch.length, paisa: total } });
        return out;
      });
      if (!made.length) return ids;
      ids.push(...made);
    }
  }

  private async payOne(tx: Tx, o: { e: ClimateEvent; c: ClimateCover; amount: number; stage: { code: string; at: Date }; policy: Policy; claimNo: string; by: readonly [string, string]; decisionId: string; planId: string | null; now: Date }) {
    const { e, c, amount, now } = o, value = (e.reached as unknown as Record<string, Reached>)[o.stage.code].value;
    const paisa = BigInt(amount), text = `${e.danger === 'FLOOD' ? 'Flood' : 'Earthquake'} in ${e.area}: part “${o.stage.code}”`;
    const claim = await tx.claim.create({ data: {
      tenantId: c.tenantId, policyId: c.policyId, memberId: c.memberNo ? c.id : null, kind: 'PARAMETRIC', status: 'APPROVED', claimNo: o.claimNo,
      claimedPaisa: paisa, eligiblePaisa: paisa, approvedPaisa: paisa, lossDate: o.stage.at, slaDueAt: new Date(now.getTime() + 3 * DAY), createdByUserId: o.by[1], createdAt: now,
      details: { climate: { eventId: e.id, eventNo: e.no, stage: o.stage.code, value, area: e.area, family: c.name, automatic: !!o.planId } },
      lines: { create: [{ tenantId: c.tenantId, benefit: o.stage.code, description: text, claimedPaisa: paisa, eligiblePaisa: paisa, approvedPaisa: paisa }] },
      events: { create: [{ tenantId: c.tenantId, status: 'INTIMATED', at: now, note: 'Opened by the event; nobody had to file' }, { tenantId: c.tenantId, status: 'APPROVED', at: now, actorUserId: o.by[1], note: o.planId ? 'Signed payout plan' : 'Event signed by two people' }] },
    } });
    const family = !c.partyId;
    const d = await tx.disbursement.create({ data: { tenantId: c.tenantId, claimId: claim.id, payeeType: family ? 'FAMILY' : 'CUSTOMER', payeeRef: c.partyId ?? c.id, amountPaisa: paisa, status: 'SENDING', makerUserId: o.by[0], checkerUserId: o.by[1], createdAt: now } });
    await tx.climatePayment.create({ data: { tenantId: c.tenantId, eventId: e.id, coverId: c.id, stage: o.stage.code, claimId: claim.id, disbursementId: d.id, amountPaisa: paisa, automatic: !!o.planId, planId: o.planId, createdAt: now } });
    await this.ledger.claimApproved(tx, { policyId: o.policy.id, tenantId: c.tenantId, at: now, cid: e.id, ...(await this.versions.classify(tx, o.policy)) }, claim.id, claim.claimNo, amount, o.decisionId);
    await this.payouts.create(tx, { tenantId: c.tenantId, source: { type: 'disbursement', id: d.id }, amountPaisa: amount, title: `Claim ${claim.claimNo}`, decisionId: o.decisionId, at: now, partyId: c.partyId, payeeName: c.name, to: c.walletAccount ? { provider: c.walletProvider!, account: c.walletAccount } : undefined });
    return claim.id;
  }

  // ---- the two signatures ----
  /** A correction that arrived before the signature counts: we do not sign what the records no longer show. */
  private async stillTrue(tx: Tx, e: ClimateEvent, p: Product) {
    for (const [code, r] of Object.entries(e.reached as unknown as Record<string, Reached>)) {
      const used = await tx.hazardReading.findMany({ where: { id: { in: r.used } } });
      const now = newest((await tx.hazardReading.findMany({ where: { station: e.station, at: { in: used.map((u) => u.at) } } })).map(asReading));
      const rule = ruleOf(p.def, e.area, code);
      for (const u of used) {
        const latest = now.find((x) => x.source === u.source && x.metric === u.metric && x.kind === u.kind && x.at.getTime() === u.at.getTime())!;
        const line = rule.conditions.find((c) => c.metric === u.metric)?.line;
        if (latest.doubtful || (line !== undefined && latest.value < line)) throw new ConflictException('A measurement behind this event was corrected or marked doubtful since. Check the readings first');
      }
    }
  }
  private async find(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM climate_event WHERE id = ${id}::uuid FOR UPDATE`;
    const e = await tx.climateEvent.findUnique({ where: { id } });
    if (!e) throw new NotFoundException('Event not found');
    return e;
  }
  /** Everything signing would set in motion: every part of the sum for every family covered when the line was crossed. */
  private async atStake(tx: Tx, e: ClimateEvent) {
    const r = await tx.climateCover.aggregate({ where: this.covered(e.tenantId, e.danger, e.area, e.openedAt), _sum: { sumPaisa: true }, _count: true });
    return { families: r._count, paisa: Number(r._sum.sumPaisa ?? 0) };
  }
  async confirm(a: AuthContext, cid: string, id: string) {
    const now = await this.clock.now(a.tenantId);
    await this.prisma.withTenant(a.tenantId!, async (tx) => {
      const e = await this.find(tx, id);
      if (e.status !== 'PROPOSED') throw new ConflictException(`Event is ${e.status}`);
      await this.stillTrue(tx, e, await this.product(tx, e.tenantId, e.productVersionId));
      await tx.climateEvent.update({ where: { id }, data: { status: 'CONFIRMED', confirmedByUserId: a.userId, confirmedAt: now } });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'climate.confirmed', entityType: 'climate_event', entityId: id, correlationId: cid });
    });
    return { id, status: 'CONFIRMED' };
  }
  async sign(a: AuthContext, cid: string, id: string) {
    const now = await this.clock.now(a.tenantId);
    await this.prisma.withTenant(a.tenantId!, async (tx) => {
      const e = await this.find(tx, id);
      if (e.status !== 'CONFIRMED') throw new ConflictException(e.status === 'PROPOSED' ? 'A first person has to confirm the event' : 'This event is already signed');
      if (e.confirmedByUserId === a.userId) throw new ForbiddenException('The second signature must be another person');
      const stake = await this.atStake(tx, e), route = await this.authority.route(tx, e.tenantId, 'CLAIM', stake.paisa), needs = route.roles[route.roles.length - 1];
      if (!roleSatisfies(a.roles, needs)) throw new ForbiddenException(`Authority limit: releasing ৳${(stake.paisa / 100).toLocaleString('en-US')} needs ${needs}`);
      await this.stillTrue(tx, e, await this.product(tx, e.tenantId, e.productVersionId));
      const decision = await this.records.decide(tx, { tenantId: e.tenantId, kind: 'CLAIM_APPROVAL', subjectType: 'climate_event', subjectId: id, outcome: 'APPROVED', by: { type: 'PERSON', userId: a.userId, authority: needs }, at: now, amountPaisa: stake.paisa });
      await tx.climateEvent.update({ where: { id }, data: { status: 'SIGNED', signedByUserId: a.userId, signedAt: now, decisionId: decision.id } });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'climate.signed', entityType: 'climate_event', entityId: id, after: { families: stake.families, paisa: stake.paisa }, correlationId: cid });
    });
    await this.run();
    return { id, status: 'SIGNED' };
  }
  /** One press. Holds until two people sign a new plan. */
  async stop(a: AuthContext, cid: string, reason: string) {
    const now = await this.clock.now(a.tenantId);
    await this.prisma.withTenant(a.tenantId!, async (tx) => {
      await tx.climateStop.create({ data: { tenantId: a.tenantId!, byUserId: a.userId, reason, at: now } });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'climate.automatic_stopped', entityType: 'tenant', entityId: a.tenantId!, reason, correlationId: cid });
    });
    return { stopped: true };
  }

  // ---- what people see ----
  private async figures(tx: Tx, e: ClimateEvent) {
    const paid = await tx.climatePayment.findMany({ where: { eventId: e.id }, select: { coverId: true, disbursementId: true, amountPaisa: true, automatic: true } });
    const arrived = paid.length ? await tx.disbursement.aggregate({ where: { id: { in: paid.map((x) => x.disbursementId) }, status: 'RELEASED' }, _sum: { amountPaisa: true }, _count: true }) : null;
    return { families: new Set(paid.map((x) => x.coverId)).size, approvedPaisa: paid.reduce((a, x) => a + Number(x.amountPaisa), 0), arrived: arrived?._count ?? 0, payments: paid.length, arrivedPaisa: Number(arrived?._sum.amountPaisa ?? 0), automatic: paid.some((x) => x.automatic) };
  }
  async list(a: AuthContext) {
    const tenantId = a.tenantId!;
    return this.prisma.withTenant(tenantId, async (tx) => {
      const events = await tx.climateEvent.findMany({ where: { tenantId }, orderBy: { no: 'desc' }, take: 30 }), now = await this.clock.now(tenantId), products = await this.climate.products(tx, tenantId);
      const names = new Map((await tx.user.findMany({ where: { id: { in: events.flatMap((e) => [e.confirmedByUserId, e.signedByUserId].flatMap((x) => (x ? [x] : []))) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      const plan = await settingAt(tx, tenantId, 'QUAKE_PLAN', now);
      return { plan: plan && { ...plan.value, live: !!(await this.plan(tx, tenantId, now)) }, events: await Promise.all(events.map(async (e) => {
        const p = products.find((x) => x.id === e.productVersionId), stake = await this.atStake(tx, e), route = await this.authority.route(tx, tenantId, 'CLAIM', stake.paisa), needs = route.roles[route.roles.length - 1];
        return { id: e.id, no: e.no, danger: e.danger, area: e.area, areaName: p?.def.inputs.find((i) => i.key === p.def.climate.areaInput)?.options?.find((o) => o.value === e.area)?.label ?? { en: e.area }, status: e.status, openedAt: e.openedAt,
          stages: (p?.def.climate.stages ?? []).map((s) => ({ code: s.code, name: s.name, sharePct: s.sharePct, reached: (e.reached as unknown as Record<string, Reached>)[s.code] ?? null })),
          atStake: stake, needs, paid: await this.figures(tx, e), confirmedBy: names.get(e.confirmedByUserId ?? '') ?? null, signedBy: names.get(e.signedByUserId ?? '') ?? null,
          mayConfirm: e.status === 'PROPOSED', maySign: e.status === 'CONFIRMED' && e.confirmedByUserId !== a.userId && roleSatisfies(a.roles, needs) };
      })) };
    });
  }
  /** For anyone: what was measured, what line it crossed and what was paid. No names and no personal data. */
  async publicList() {
    return this.prisma.withSystem('public events', async (tx) => {
      const events = await tx.climateEvent.findMany({ orderBy: { openedAt: 'desc' }, take: 20 }), products = await this.climate.products(tx);
      const tenants = new Map((await tx.tenant.findMany({ select: { id: true, name: true } })).map((t) => [t.id, t.name]));
      return Promise.all(events.map(async (e) => {
        const p = products.find((x) => x.id === e.productVersionId), a = p?.def.climate.areas.find((x) => x.code === e.area), f = await this.figures(tx, e), reached = e.reached as unknown as Record<string, Reached>;
        return { insurer: tenants.get(e.tenantId), no: e.no, danger: e.danger, areaName: p?.def.inputs.find((i) => i.key === p.def.climate.areaInput)?.options?.find((o) => o.value === e.area)?.label ?? { en: e.area },
          station: e.station, openedAt: e.openedAt, stages: (p?.def.climate.stages ?? []).filter((s) => reached[s.code] && (e.danger !== 'EARTHQUAKE' || s.release === 'SIGNED_PLAN' || e.status === 'SIGNED')).map((s) => ({ name: s.name, at: reached[s.code].at, value: reached[s.code].value, line: a!.lines[s.code] })),
          families: f.families, paidPaisa: f.arrivedPaisa, approvedPaisa: f.approvedPaisa };
      }));
    });
  }
}
