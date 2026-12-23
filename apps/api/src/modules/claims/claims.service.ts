import { dhakaDate } from '../billing/helpers';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnModuleInit, UnprocessableEntityException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma, type Admission } from '@prisma/client';
import { resolveCoverages, validateDefinition } from '@rokkhok/product-schemas';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { SmsPort } from '../../adapters/sms/sms.port';
import { LedgerService } from '../ledger/ledger.service';
import { PolicyVersionService } from '../ledger/policy-version.service';
import { RecordsService, type EvidenceInput } from '../ledger/records.service';
import { PayoutService, type Paid, type Sms } from '../payouts/payout.service';
import { FraudService, type FraudInput } from './fraud.service';
import { lockPolicy } from '../billing/helpers';
import { raiseWaiting } from '../billing/endorsement.service';
import { AuthorityService } from './authority.service';
import { ReserveService } from './reserve.service';
import { assessClaim, extractBill, roleSatisfies, summarise, type LineIn } from './rules';

const DAY = 86400000;
const SLA_HOURS = 72;
const PREAUTH_VALID_DAYS = 7;
const json = (v: unknown) => v as Prisma.InputJsonValue;
const num = (b: bigint | number) => Number(b);
const tk = (p: number) => `Tk ${(p / 100).toLocaleString('en-US')}`;
const OPEN_PREAUTH = ['APPROVED', 'PARTIALLY_APPROVED'];

export interface ReimbursementIn { policyId: string; hospitalName: string; diagnosis: string; admissionDate: string; lines: LineIn[]; statedTotalPaisa?: number }

@Injectable()
export class ClaimsService implements OnModuleInit {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly outbox: OutboxService, private readonly clock: ClockService, private readonly sms: SmsPort, private readonly fraud: FraudService,
    private readonly ledger: LedgerService, private readonly versions: PolicyVersionService, private readonly records: RecordsService,
    private readonly authority: AuthorityService, private readonly reserves: ReserveService, private readonly payouts: PayoutService) {}
  onModuleInit() { this.payouts.whenPaid('disbursement', (tx, p) => this.paid(tx, p)); }

  // ------------ shared helpers ------------
  /**
   * Cover, and what is left of it. With `at`, the cover of that day: a claim is judged on the terms in force on the
   * day of loss, however the policy looks today. A limit raised shortly before the loss does not count yet.
   */
  async policyContext(tx: Tx, policyId: string, o: { at?: Date; now?: Date; memberId?: string | null; exceptClaimId?: string; exceptPreAuthId?: string } = {}) {
    const policy = await tx.policy.findUniqueOrThrow({ where: { id: policyId } });
    const pv = await tx.productVersion.findUniqueOrThrow({ where: { id: policy.productVersionId } });
    const def = validateDefinition(pv.definition);
    if (!def.ok) throw new UnprocessableEntityException('Product definition invalid');
    const resolve = (input: unknown) => resolveCoverages(def.definition.coverages, input as Record<string, unknown>);
    const then = o.at ? await this.versions.asOf(tx, policyId, o.at, o.now ?? o.at) : null;
    const input = then?.input ?? (policy.input as Record<string, unknown>);
    // A policy cancelled in the free-look period was refunded in full, so it never covered anything.
    let status: string = policy.status === 'CANCELLED' ? 'CANCELLED' : then?.status ?? policy.status;
    let startsAt = policy.startsAt;
    let coverages = resolve(input);
    const findings: { code: string; severity: 'INFO' | 'WARN'; message: string }[] = [];

    if (o.at && then && policy.line === 'HEALTH') {
      const seen = new Map<number, Awaited<ReturnType<PolicyVersionService['during']>>>();
      const before = async (days: number) => { if (!seen.has(days)) seen.set(days, await this.versions.during(tx, policyId, new Date(o.at!.getTime() - days * DAY), o.at!, o.now ?? o.at!)); return seen.get(days)!; };
      coverages = await Promise.all(coverages.map(async (c) => {
        const days = raiseWaiting(c.waitingDays);
        const lowest = Math.min(...(await before(days)).map((v) => resolve(v.input).find((x) => x.code === c.code)?.limit ?? Infinity), c.limit ?? Infinity);
        if (lowest === (c.limit ?? Infinity)) return c;
        findings.push({ code: 'RAISED_LIMIT_WAITING', severity: 'INFO', message: `${c.name.en}: the limit was raised less than ${days} days before the loss, so the earlier limit applies.` });
        return { ...c, limit: lowest };
      }));
      const family = (i: Record<string, unknown>) => (i.spouse ? 1 : 0) + Number(i.children ?? 0);
      if ((await before(30)).some((v) => family(v.input) < family(input))) findings.push({ code: 'RECENT_FAMILY_CHANGE', severity: 'WARN', message: 'A family member was added less than 30 days before the loss. Please confirm who the patient is.' });
    }
    const member = o.memberId ? await tx.groupMember.findUnique({ where: { id: o.memberId } }) : null;
    if (member) {
      if (member.joinedAt && startsAt && member.joinedAt > startsAt) startsAt = member.joinedAt;
      if (member.leftAt && (o.at ?? o.now ?? new Date()) > member.leftAt) status = 'MEMBER_LEFT';
    }
    // On a group policy the limit belongs to each employee, not to the company.
    const own = policy.groupOrgId ? { policyId, memberId: o.memberId ?? null } : { policyId };
    const claims = await tx.claim.findMany({ where: { ...own, id: { not: o.exceptClaimId }, status: { in: ['APPROVED', 'PAYMENT_INSTRUCTED', 'PAID'] } }, select: { approvedPaisa: true } });
    const holds = await tx.preAuth.findMany({ where: { ...own, id: { not: o.exceptPreAuthId }, status: { in: OPEN_PREAUTH } }, select: { approvedPaisa: true } });
    const utilised = claims.reduce((a, c) => a + num(c.approvedPaisa), 0), reserved = holds.reduce((a, c) => a + num(c.approvedPaisa), 0);
    const annual = coverages.find((c) => c.code === 'HOSPITALISATION')?.limit ?? null;
    return { policy, status, startsAt, endsAt: policy.endsAt, input, coverages, findings, utilised, reserved, left: annual === null ? null : Math.max(0, annual - utilised - reserved), productName: def.definition.name, definition: def.definition };
  }

  private async event(tx: Tx, tenantId: string, claimId: string, status: string, at: Date, actor?: string, note?: string) {
    await tx.claimEvent.create({ data: { tenantId, claimId, status, at, actorUserId: actor, note } });
  }

  private view(c: any) {
    return { ...c, claimedPaisa: num(c.claimedPaisa), eligiblePaisa: num(c.eligiblePaisa), approvedPaisa: num(c.approvedPaisa),
      lines: c.lines?.map((l: any) => ({ ...l, claimedPaisa: num(l.claimedPaisa), eligiblePaisa: num(l.eligiblePaisa), approvedPaisa: num(l.approvedPaisa) })),
      tasks: c.tasks?.map((t: any) => ({ ...t, limitPaisa: t.limitPaisa === null ? null : num(t.limitPaisa) })),
      disbursements: c.disbursements?.map((d: any) => ({ ...d, amountPaisa: num(d.amountPaisa) })) };
  }
  private pview(p: any) { return { ...p, estimatePaisa: num(p.estimatePaisa), approvedPaisa: num(p.approvedPaisa) }; }

  /** Health: rules + Document AI + authority matrix, then the shared insertClaim. */
  private async createClaim(tx: Tx, o: {
    a: AuthContext; cid: string; policyId: string; kind: 'CASHLESS' | 'REIMBURSEMENT'; lines: LineIn[]; lossDate: Date; diagnosis?: string; statedTotalPaisa?: number;
    hospitalOrgId?: string; preAuthId?: string; capPaisa?: number; provider?: string; now: Date; documentHash?: string; payoutAccount?: string; memberId?: string | null; openClaimId?: string | null;
  }) {
    // What is promised to a hospital for someone else's stay is already gone; this stay's own promise is what we now settle.
    const ctx = await this.policyContext(tx, o.policyId, { at: o.lossDate, now: o.now, memberId: o.memberId, exceptPreAuthId: o.preAuthId, exceptClaimId: o.openClaimId ?? undefined });
    const claimed = o.lines.reduce((a, l) => a + l.amountPaisa, 0);
    const dup = await tx.claim.count({ where: { policyId: o.policyId, claimedPaisa: BigInt(claimed), lossDate: o.lossDate, status: { notIn: ['REJECTED', 'WITHDRAWN'] } } });
    const asm = assessClaim({ coverages: ctx.coverages, policyStatus: ctx.status, policyStartsAt: ctx.startsAt, policyEndsAt: ctx.endsAt, lossDate: o.lossDate, lines: o.lines, utilisedPaisa: ctx.utilised + ctx.reserved, capPaisa: o.capPaisa, possibleDuplicate: dup > 0 });
    const extraction = extractBill({ statedTotalPaisa: o.statedTotalPaisa, lines: o.lines, diagnosis: o.diagnosis, provider: o.provider });
    // Without an uploaded file the hash falls back to a canonical hash of the billed content (same bill => same hash).
    const documentHash = o.documentHash ?? createHash('sha256').update(JSON.stringify([o.hospitalOrgId ?? o.provider ?? '', o.diagnosis, o.lines.map((l) => [l.benefit, l.description, l.amountPaisa])])).digest('hex');
    const { roles, limitPaisa } = await this.authority.route(tx, ctx.policy.tenantId, 'CLAIM', asm.eligiblePaisa);
    return this.insertClaim(tx, {
      a: o.a, cid: o.cid, policy: ctx.policy, memberId: o.memberId, openClaimId: o.openClaimId, kind: o.kind, lossDate: o.lossDate, diagnosis: o.diagnosis, providerOrgId: o.hospitalOrgId, preAuthId: o.preAuthId, now: o.now,
      lines: asm.lines.map((l) => ({ benefit: l.benefit, description: l.description, claimedPaisa: l.amountPaisa, eligiblePaisa: l.eligiblePaisa, reasonCode: l.reasonCode })),
      findings: [...ctx.findings, ...asm.findings], details: { extraction, summary: summarise(asm, claimed, extraction), statedTotalPaisa: o.statedTotalPaisa ?? null, documentHash, payoutAccount: o.payoutAccount ?? null },
      roles, limitPaisa, fraud: { documentHash, payoutAccount: o.payoutAccount },
    });
  }

  /**
   * Shared by every claim kind: persists the claim, lines, approval tasks, SLA clock, first reserve, history, audit,
   * event and fraud signals. With `openClaimId` the bill goes into the claim an admission already opened.
   */
  async insertClaim(tx: Tx, o: {
    a: AuthContext; cid: string; policy: { id: string; tenantId: string; partyId: string | null; startsAt: Date | null }; kind: 'CASHLESS' | 'REIMBURSEMENT' | 'MOTOR' | 'DEATH';
    lines: { benefit: string; description: string; claimedPaisa: number; eligiblePaisa: number; reasonCode: string | null }[]; findings: unknown[]; details: Record<string, unknown>;
    lossDate: Date; diagnosis?: string; providerOrgId?: string; preAuthId?: string; roles: string[]; now: Date; status?: 'APPROVAL_PENDING' | 'INTIMATED' | 'UNDER_REVIEW';
    fraud?: Partial<FraudInput>; memberId?: string | null; openClaimId?: string | null; limitPaisa?: number | null; reservePaisa?: number;
  }) {
    await lockPolicy(tx, o.policy.id);
    const claimed = o.lines.reduce((a, l) => a + l.claimedPaisa, 0), eligible = o.lines.reduce((a, l) => a + l.eligiblePaisa, 0);
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${o.policy.tenantId + 'claim-no'}))`;
    const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: o.policy.tenantId } });
    const seq = (await tx.claim.count({ where: { tenantId: o.policy.tenantId } })) + 1;
    const status = o.status ?? 'APPROVAL_PENDING';
    const open = o.openClaimId ? await tx.claim.findUniqueOrThrow({ where: { id: o.openClaimId } }) : null;
    if (open && open.status !== 'INTIMATED') throw new ConflictException(`The claim for this stay is ${open.status}`);
    const body = {
      status, claimedPaisa: BigInt(claimed), eligiblePaisa: BigInt(eligible), preAuthId: o.preAuthId, lossDate: o.lossDate, diagnosis: o.diagnosis,
      details: json({ ...((open?.details as object | null) ?? {}), ...o.details }), findings: json(o.findings), slaDueAt: new Date(o.now.getTime() + SLA_HOURS * 3600000),
      lines: { create: o.lines.map((l) => ({ tenantId: o.policy.tenantId, benefit: l.benefit, description: l.description, claimedPaisa: BigInt(l.claimedPaisa), eligiblePaisa: BigInt(l.eligiblePaisa), reasonCode: l.reasonCode })) },
      tasks: { create: this.tasks(o.policy.tenantId, o.roles, o.limitPaisa) },
    };
    const claim = open ? await tx.claim.update({ where: { id: open.id }, data: body }) : await tx.claim.create({
      data: { ...body, tenantId: o.policy.tenantId, policyId: o.policy.id, memberId: o.memberId ?? null, kind: o.kind, claimNo: `CLM-${tenant.code}-${String(seq).padStart(6, '0')}`, hospitalOrgId: o.providerOrgId, createdByUserId: o.a.userId, createdAt: o.now },
    });
    await this.records.addEvidence(tx, this.claimEvidence(claim, o.details, o.a));
    if (!open) await this.event(tx, claim.tenantId, claim.id, 'INTIMATED', o.now, o.a.userId);
    await this.reserves.set(tx, claim, o.reservePaisa ?? eligible, { reason: open ? 'Bill received' : 'First reserve', decided: { type: 'RULE', ruleRef: 'first_reserve' }, now: o.now, cid: o.cid });
    if (status !== 'INTIMATED') await this.event(tx, claim.tenantId, claim.id, status, o.now, undefined, o.roles.length ? `Rules run; approval levels: ${o.roles.join(' > ')}` : 'Under review');
    const signals = await this.fraud.evaluate(tx, { claimId: claim.id, tenantId: claim.tenantId, policyId: o.policy.id, partyId: o.policy.partyId, lossDate: o.lossDate, policyStartsAt: o.policy.startsAt, ...o.fraud });
    await this.audit.record(tx, { tenantId: claim.tenantId, actorUserId: o.a.userId, actorOrgId: o.a.orgId, action: open ? 'claim.bill_added' : 'claim.intimated', entityType: 'claim', entityId: claim.id, after: { claimNo: claim.claimNo, kind: o.kind, claimed, eligible, roles: o.roles, fraudSignals: signals.map((s) => s.code) }, correlationId: o.cid });
    await this.outbox.emit(tx, { tenantId: claim.tenantId, type: open ? 'ClaimBillReceived' : 'ClaimIntimated', payload: { claimId: claim.id }, correlationId: o.cid });
    return claim;
  }

  private tasks(tenantId: string, roles: string[], limitPaisa?: number | null) { return roles.map((r, i) => ({ tenantId, level: i + 1, requiredRole: r, limitPaisa: roles.length > 1 || limitPaisa == null ? null : BigInt(limitPaisa) })); }

  /** What the claim was filed with. Each item keeps its source and hash, so a decision can always be traced to it. */
  private claimEvidence(c: { id: string; tenantId: string }, d: Record<string, unknown>, a: AuthContext): EvidenceInput[] {
    const base = { tenantId: c.tenantId, subjectType: 'claim', subjectId: c.id, source: a.orgType.toLowerCase(), userId: a.userId };
    const photos = (d.photos ?? []) as { name: string; sha256: string; phash?: string; takenAt?: string; lat?: number; lng?: number }[];
    return [
      ...(typeof d.documentHash === 'string' ? [{ ...base, kind: 'BILL' as const, sha256: d.documentHash, detail: { statedTotalPaisa: d.statedTotalPaisa ?? null } }] : []),
      ...photos.map((p) => ({ ...base, kind: 'PHOTO' as const, sha256: p.sha256, capturedAt: p.takenAt, lat: p.lat, lng: p.lng, detail: { name: p.name, phash: p.phash ?? null } })),
      ...((d.documents ?? []) as string[]).map((name) => ({ ...base, kind: 'DOCUMENT' as const, detail: { name } })),
    ];
  }

  // ------------ hospital portal (scoped by the hospital's own org id; never trusts the body) ------------
  async findByCard(tx: Tx, token: string) {
    const direct = await tx.policy.findUnique({ where: { ecardToken: token } });
    if (direct) {
      const holder = direct.partyId ? await tx.party.findUnique({ where: { id: direct.partyId }, select: { fullName: true } }) : null;
      return { policy: direct, memberId: null as string | null, memberName: ((direct.insured as any)?.members?.[0]?.name as string | undefined) ?? holder?.fullName ?? 'Policyholder' };
    }
    const gm = await tx.groupMember.findUnique({ where: { ecardToken: token } });
    if (!gm) throw new NotFoundException('Unknown e-card');
    return { policy: await tx.policy.findUniqueOrThrow({ where: { id: gm.policyId } }), memberId: gm.id as string | null, memberName: gm.name };
  }

  async eligibility(a: AuthContext, cid: string, token: string) {
    const now = await this.clock.now();
    return this.prisma.withSystem('hospital eligibility', async (tx) => {
      const { policy, memberId, memberName } = await this.findByCard(tx, token);
      if (policy.line !== 'HEALTH') throw new UnprocessableEntityException('Not a health policy');
      const ctx = await this.policyContext(tx, policy.id, { at: now, now, memberId });
      const hosp = ctx.coverages.find((c) => c.code === 'HOSPITALISATION');
      const annual = hosp?.limit ?? 0;
      const inForce = ctx.status === 'IN_FORCE' && !!policy.endsAt && policy.endsAt > now;
      const waitingOver = !!ctx.startsAt && now.getTime() - ctx.startsAt.getTime() >= (hosp?.waitingDays ?? 0) * 86400000;
      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: policy.tenantId } });
      await this.audit.record(tx, { tenantId: policy.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'hospital.eligibility_checked', entityType: 'policy', entityId: policy.id, after: { hospitalOrgId: a.orgId }, correlationId: cid });
      // FHIR CoverageEligibilityResponse shape (subset). Minimum necessary: no premium, no other policies.
      return {
        resourceType: 'CoverageEligibilityResponse', outcome: 'complete', insurer: tenant.name, policyNumber: policy.number, memberName,
        insurance: [{ inforce: inForce && waitingOver, benefitBalance: [{ category: 'hospitalisation', financial: [{ type: 'annual-limit', allowedMoney: annual, usedMoney: ctx.utilised + ctx.reserved, remaining: Math.max(0, annual - ctx.utilised - ctx.reserved) }] }] }],
        checks: { inForce, waitingPeriodOver: waitingOver, waitingDays: hosp?.waitingDays ?? 0 }, eligible: inForce && waitingOver,
      };
    });
  }

  async requestPreAuth(a: AuthContext, cid: string, b: { ecardToken: string; diagnosis: string; estimatePaisa: number; admissionDate?: string; services: LineIn[] }) {
    const now = await this.clock.now();
    // A hospital asking now means today in Dhaka, by our clock and not the browser's.
    const admissionDate = b.admissionDate ?? dhakaDate(now);
    return this.prisma.withSystem('preauth request', async (tx) => {
      const { policy, memberId, memberName } = await this.findByCard(tx, b.ecardToken);
      if (policy.line !== 'HEALTH') throw new UnprocessableEntityException('Not a health policy');
      const ctx = await this.policyContext(tx, policy.id, { at: new Date(admissionDate), now, memberId });
      if (ctx.status !== 'IN_FORCE') throw new ConflictException('Policy is not in force');
      const remaining = ctx.left ?? 0;
      // The hospital may have told us about this stay already; then a claim is waiting for exactly this bill.
      const stay = await tx.admission.findFirst({ where: { policyId: policy.id, memberId, hospitalOrgId: a.orgId, claimId: { not: null } }, orderBy: { createdAt: 'desc' } });
      const open = stay ? await tx.claim.findFirst({ where: { id: stay.claimId!, status: 'INTIMATED' } }) : null;
      const claimId = open && !(await tx.preAuth.count({ where: { claimId: open.id, status: { not: 'DENIED' } } })) ? open.id : null;
      const recommended = Math.min(b.estimatePaisa, remaining);
      const fhir = {
        resourceType: 'Claim', use: 'preauthorization', status: 'active', created: now.toISOString(), provider: { reference: `Organization/${a.orgId}` },
        patient: { display: memberName }, diagnosis: [{ diagnosisCodeableConcept: { text: b.diagnosis } }], total: { value: b.estimatePaisa / 100, currency: 'BDT' },
        item: b.services.map((s, i) => ({ sequence: i + 1, productOrService: { text: s.description }, category: { text: s.benefit }, net: { value: s.amountPaisa / 100, currency: 'BDT' } })),
      };
      const pa = await tx.preAuth.create({ data: { tenantId: policy.tenantId, policyId: policy.id, memberName, memberId, claimId, hospitalOrgId: a.orgId, diagnosis: b.diagnosis, estimatePaisa: BigInt(b.estimatePaisa), request: json({ ...fhir, admissionDate, recommendedPaisa: recommended }) } });
      await this.audit.record(tx, { tenantId: policy.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'preauth.requested', entityType: 'pre_auth', entityId: pa.id, after: { estimate: b.estimatePaisa }, correlationId: cid });
      await this.outbox.emit(tx, { tenantId: policy.tenantId, type: 'PreAuthRequested', payload: { preAuthId: pa.id }, correlationId: cid });
      return { ...this.pview(pa), recommendedPaisa: recommended };
    });
  }

  async hospitalPreAuths(a: AuthContext) {
    return this.prisma.withSystem('hospital preauths', async (tx) => (await tx.preAuth.findMany({ where: { hospitalOrgId: a.orgId }, orderBy: { createdAt: 'desc' }, take: 100 })).map((p) => this.pview(p)));
  }
  async hospitalClaims(a: AuthContext) {
    return this.prisma.withSystem('hospital claims', async (tx) => (await tx.claim.findMany({ where: { hospitalOrgId: a.orgId }, include: { disbursements: true }, orderBy: { createdAt: 'desc' }, take: 100 })).map((c) => ({
      id: c.id, claimNo: c.claimNo, status: c.status, claimedPaisa: num(c.claimedPaisa), approvedPaisa: num(c.approvedPaisa), paymentStatus: c.disbursements[0]?.status ?? null,
    })));
  }

  /** `after` runs in the same transaction, so what the AI reader recorded is saved with the claim or not at all. */
  async finalBill(a: AuthContext, cid: string, preAuthId: string, b: { lines: LineIn[]; statedTotalPaisa?: number; documentHash?: string }, after?: (tx: Tx, claim: { id: string; tenantId: string }) => Promise<void>) {
    const now = await this.clock.now();
    return this.prisma.withSystem('final bill', async (tx) => {
      const pa = await tx.preAuth.findFirst({ where: { id: preAuthId, hospitalOrgId: a.orgId } });
      if (!pa) throw new NotFoundException('Pre-authorisation not found');
      if (!OPEN_PREAUTH.includes(pa.status)) throw new ConflictException(`Pre-authorisation is ${pa.status}`);
      const claim = await this.createClaim(tx, {
        a, cid, policyId: pa.policyId, kind: 'CASHLESS', lines: b.lines, statedTotalPaisa: b.statedTotalPaisa, diagnosis: pa.diagnosis, hospitalOrgId: a.orgId, preAuthId: pa.id, memberId: pa.memberId, openClaimId: pa.claimId,
        lossDate: new Date((pa.request as any).admissionDate), capPaisa: num(pa.approvedPaisa), provider: 'Demo City Hospital', documentHash: b.documentHash, now,
      });
      await tx.preAuth.update({ where: { id: pa.id }, data: { status: 'FINAL_BILL_SUBMITTED' } });
      await after?.(tx, claim);
      return this.claimDetailTx(tx, claim.id);
    });
  }

  // ------------ customer reimbursement ------------
  async reimbursement(a: AuthContext, cid: string, b: ReimbursementIn) {
    const now = await this.clock.now();
    return this.prisma.withSystem('reimbursement', async (tx) => this.claimDetailTx(tx, (await this.reimburse(tx, a, cid, b, now)).id));
  }
  /** Also used by the claim concierge, inside the transaction of its approved action. */
  async reimburse(tx: Tx, a: AuthContext, cid: string, b: ReimbursementIn, now: Date) {
    const party = await tx.party.findUnique({ where: { userId: a.userId } });
    const pol = party && (await tx.policy.findFirst({ where: { id: b.policyId, partyId: party.id } }));
    if (!pol) throw new NotFoundException('Policy not found');
    if (pol.line !== 'HEALTH') throw new UnprocessableEntityException('Only health reimbursement is supported here');
    // A claim we opened after asking about a flood is waiting for exactly this bill.
    const open = await tx.claim.findFirst({ where: { policyId: pol.id, kind: 'REIMBURSEMENT', status: 'INTIMATED', details: { path: ['foundBy'], not: Prisma.AnyNull } } });
    return this.createClaim(tx, { openClaimId: open?.id, a, cid, policyId: pol.id, kind: 'REIMBURSEMENT', lines: b.lines, statedTotalPaisa: b.statedTotalPaisa, diagnosis: b.diagnosis, lossDate: new Date(b.admissionDate), provider: b.hospitalName, now });
  }
  async myClaims(a: AuthContext) {
    return this.prisma.withSystem('my claims', async (tx) => {
      const party = await tx.party.findUnique({ where: { userId: a.userId } });
      if (!party) return [];
      const pols = await tx.policy.findMany({ where: { partyId: party.id }, select: { id: true } });
      return (await tx.claim.findMany({ where: { OR: [{ policyId: { in: pols.map((p) => p.id) } }, { createdByUserId: a.userId }] }, include: { lines: true, events: { orderBy: { at: 'asc' } } }, orderBy: { createdAt: 'desc' } })).map((c) => this.view(c));
    });
  }

  // ------------ insurer: pre-auth decisions ------------
  async tenantPreAuths(tenantId: string) { return this.prisma.withTenant(tenantId, async (tx) => (await tx.preAuth.findMany({ orderBy: { createdAt: 'desc' }, take: 100 })).map((p) => this.pview(p))); }

  async decidePreAuth(a: AuthContext, cid: string, id: string, d: { decision: 'APPROVE' | 'PARTIAL' | 'DENY' | 'QUERY'; approvedPaisa?: number; note: string }) {
    const now = await this.clock.now();
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const found = await tx.preAuth.findUnique({ where: { id } });
      if (!found) throw new NotFoundException('Pre-authorisation not found');
      await lockPolicy(tx, found.policyId);
      const pa = await tx.preAuth.findUniqueOrThrow({ where: { id } });
      if (!['REQUESTED', 'QUERY_RAISED'].includes(pa.status)) throw new ConflictException(`Pre-authorisation is ${pa.status}`);
      const rec = (pa.request as any).recommendedPaisa as number;
      let amount = 0; let status = 'DENIED';
      if (d.decision === 'APPROVE') { amount = rec; status = 'APPROVED'; }
      if (d.decision === 'PARTIAL') { amount = d.approvedPaisa ?? 0; status = 'PARTIALLY_APPROVED'; if (amount <= 0 || amount >= rec) throw new BadRequestException('Partial approval must be above 0 and below the recommended amount'); }
      if (d.decision === 'QUERY') status = 'QUERY_RAISED';
      if (amount > 0) {
        const { left } = await this.policyContext(tx, pa.policyId, { at: new Date((pa.request as any).admissionDate), now, memberId: pa.memberId, exceptPreAuthId: pa.id });
        if (left !== null && amount > left) throw new ConflictException({ message: `Only ${tk(left)} of the yearly limit is left`, leftPaisa: left });
      }
      const { roles: [role], limitPaisa } = await this.authority.route(tx, pa.tenantId, 'PREAUTH', amount);
      if (!roleSatisfies(a.roles, role)) throw new ForbiddenException(`Authority limit: ${tk(amount)} needs ${role}`);
      const u = await tx.preAuth.update({ where: { id }, data: { status, approvedPaisa: BigInt(amount), decisionNote: d.note, decidedBy: a.userId, validUntil: amount ? new Date(now.getTime() + PREAUTH_VALID_DAYS * 86400000) : null } });
      await this.records.decide(tx, { tenantId: pa.tenantId, kind: 'PREAUTH', subjectType: 'pre_auth', subjectId: id, outcome: status, by: { type: 'PERSON', userId: a.userId, authority: role }, at: now, amountPaisa: amount, limitPaisa, reason: d.note });
      if (amount && pa.claimId) { const c = await tx.claim.findUniqueOrThrow({ where: { id: pa.claimId } }); if (c.status === 'INTIMATED') await this.reserves.set(tx, c, amount, { reason: 'Hospital stay pre-authorised', decided: { type: 'RULE', ruleRef: 'reserve_follows_preauth' }, now, cid }); }
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: `preauth.${d.decision.toLowerCase()}`, entityType: 'pre_auth', entityId: id, reason: d.note, after: { amount }, correlationId: cid });
      await this.outbox.emit(tx, { tenantId: a.tenantId, type: 'PreAuthDecided', payload: { preAuthId: id, status }, correlationId: cid });
      return this.pview(u);
    });
  }

  // ------------ insurer: claims workflow ------------
  async tenantClaims(tenantId: string, status?: string) {
    return this.prisma.withTenant(tenantId, async (tx) => (await tx.claim.findMany({ where: status ? { status: status as never } : {}, orderBy: { createdAt: 'desc' }, take: 200, include: { tasks: { orderBy: { level: 'asc' } } } })).map((c) => this.view(c)));
  }
  async claimDetail(tenantId: string, id: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const c = await tx.claim.findUnique({ where: { id }, select: { id: true, memberId: true } });
      if (!c) throw new NotFoundException('Claim not found');
      const member = c.memberId ? await tx.groupMember.findUnique({ where: { id: c.memberId }, select: { name: true, memberNo: true } }) : null;
      const captures = await tx.capture.findMany({ where: { claimId: id }, select: { id: true, sha256: true, capturedAt: true, lat: true, lng: true } });
      return { ...(await this.claimDetailTx(tx, id)), member, captures, reservePaisa: await this.reserves.current(tx, id), reserves: await this.reserves.history(tx, id), letters: await tx.letter.findMany({ where: { claimId: id }, orderBy: { createdAt: 'desc' } }) };
    });
  }

  async approve(a: AuthContext, cid: string, id: string, b: { note?: string; overrideNote?: string; lines?: { lineId: string; approvedPaisa: number }[] }) {
    const now = await this.clock.now();
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const found = await tx.claim.findUnique({ where: { id }, select: { policyId: true } });
      if (!found) throw new NotFoundException('Claim not found');
      await lockPolicy(tx, found.policyId); // two claims on one policy are approved one after the other
      const c = await tx.claim.findUniqueOrThrow({ where: { id }, include: { lines: true, tasks: { orderBy: { level: 'asc' } } } });
      if (c.status !== 'APPROVAL_PENDING') throw new ConflictException(`Claim is ${c.status}`);
      const task = c.tasks.find((t) => t.status === 'PENDING')!;
      if (!roleSatisfies(a.roles, task.requiredRole)) throw new ForbiddenException(`Authority limit: level ${task.level} needs ${task.requiredRole}`);
      if (c.tasks.some((t) => t.decidedBy === a.userId)) throw new ForbiddenException('Each approval level must be decided by a different person');
      const high = await tx.fraudSignal.count({ where: { claimId: id, severity: 'HIGH', status: 'OPEN' } });
      if (high && !(b.overrideNote && b.overrideNote.length >= 10)) throw new ConflictException('Open high-severity fraud signal: resolve it, or approve with an explicit overrideNote (min 10 characters)');
      if ((c.details as any).confirmation === 'PENDING' && !(b.overrideNote && b.overrideNote.length >= 10)) throw new ConflictException('The customer has not confirmed this hospital stay yet. Ask them, or approve with an overrideNote that says how you checked (min 10 characters)');
      if (b.lines && task.level !== 1) throw new ForbiddenException('Only the first level may adjust line amounts');
      for (const adj of b.lines ?? []) {
        const l = c.lines.find((x) => x.id === adj.lineId);
        if (!l) throw new BadRequestException('Unknown line');
        if (adj.approvedPaisa > num(l.eligiblePaisa)) throw new UnprocessableEntityException('Approved amount cannot exceed the rule-eligible amount');
      }
      await tx.approvalTask.update({ where: { id: task.id }, data: { status: 'APPROVED', decidedBy: a.userId, decidedAt: now, note: b.note } });
      const last = c.tasks.every((t) => t.id === task.id || t.status === 'APPROVED');
      if (task.level === 1) {
        const adj = new Map((b.lines ?? []).map((x) => [x.lineId, x.approvedPaisa]));
        for (const l of c.lines) await tx.claimLine.update({ where: { id: l.id }, data: { approvedPaisa: BigInt(adj.get(l.id) ?? num(l.eligiblePaisa)) } });
      }
      const total = (await tx.claimLine.findMany({ where: { claimId: id } })).reduce((s, l) => s + num(l.approvedPaisa), 0);
      if (last && ['CASHLESS', 'REIMBURSEMENT'].includes(c.kind)) {
        const { left } = await this.policyContext(tx, c.policyId, { at: c.lossDate, now, memberId: c.memberId, exceptClaimId: id });
        if (left !== null && total > left) throw new ConflictException({ message: `Only ${tk(left)} of the yearly limit is left; another claim used the rest. Check the claim again first.`, leftPaisa: left });
      }
      // A payment of nothing cannot be sent; a claim that is worth nothing is refused, with its reason.
      if (last && total <= 0) throw new ConflictException('Nothing is payable on this claim, so it cannot be approved. Reject it and give the reason.');
      const decision = await this.records.decide(tx, { tenantId: c.tenantId, kind: 'CLAIM_APPROVAL', subjectType: 'claim', subjectId: id, outcome: last ? 'APPROVED' : `LEVEL_${task.level}_APPROVED`, by: { type: 'PERSON', userId: a.userId, authority: task.requiredRole }, at: now, amountPaisa: total, limitPaisa: task.limitPaisa === null ? null : num(task.limitPaisa), reason: b.overrideNote ?? b.note, evidenceIds: await this.records.evidenceIds(tx, 'claim', id) });
      if (last) {
        await tx.claim.update({ where: { id }, data: { status: 'APPROVED', approvedPaisa: BigInt(total) } });
        await this.event(tx, c.tenantId, id, 'APPROVED', now, a.userId, b.note);
        const pol = await tx.policy.findUniqueOrThrow({ where: { id: c.policyId } });
        await this.createDisbursements(tx, c, pol.partyId, total, now);
        await this.reserves.set(tx, c, 0, { reason: 'Approved: the exact amount is now payable', decided: decision.id, now, cid });
        await this.ledger.claimApproved(tx, { policyId: pol.id, tenantId: c.tenantId, at: now, cid, ...(await this.versions.classify(tx, pol)) }, c.id, c.claimNo, total, decision.id);
        await this.outbox.emit(tx, { tenantId: c.tenantId, type: 'ClaimApproved', payload: { claimId: id, total }, correlationId: cid });
      } else { await this.event(tx, c.tenantId, id, 'APPROVAL_PENDING', now, a.userId, `Level ${task.level} approved`); }
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'claim.approval_level', entityType: 'claim', entityId: id, reason: b.note, after: { level: task.level, role: task.requiredRole, final: last, fraudOverride: high ? b.overrideNote : undefined }, correlationId: cid });
      return this.claimDetailTx(tx, id);
    });
  }

  /** Runs the rules again on the same bill, for example after another claim used part of the limit. Approvals start over. */
  async reassess(a: AuthContext, cid: string, id: string) {
    const now = await this.clock.now();
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const found = await tx.claim.findUnique({ where: { id } });
      if (!found || !['CASHLESS', 'REIMBURSEMENT'].includes(found.kind)) throw new NotFoundException('Health claim not found');
      await lockPolicy(tx, found.policyId);
      const c = await tx.claim.findUniqueOrThrow({ where: { id }, include: { lines: true } });
      if (c.status !== 'APPROVAL_PENDING') throw new ConflictException(`Claim is ${c.status}`);
      const ctx = await this.policyContext(tx, c.policyId, { at: c.lossDate, now, memberId: c.memberId, exceptClaimId: id, exceptPreAuthId: c.preAuthId ?? undefined });
      const pa = c.preAuthId ? await tx.preAuth.findUnique({ where: { id: c.preAuthId } }) : null;
      const asm = assessClaim({ coverages: ctx.coverages, policyStatus: ctx.status, policyStartsAt: ctx.startsAt, policyEndsAt: ctx.endsAt, lossDate: c.lossDate, lines: c.lines.map((l) => ({ benefit: l.benefit, description: l.description, amountPaisa: num(l.claimedPaisa) })), utilisedPaisa: ctx.utilised + ctx.reserved, capPaisa: pa ? num(pa.approvedPaisa) : undefined, possibleDuplicate: false });
      // A cut a person already made stays: the rules can lower it further, never raise it back.
      const paid = asm.lines.map((l, i) => Math.min(l.eligiblePaisa, c.lines[i].reasonCode === 'ABOVE_AGREED_PRICE' ? num(c.lines[i].eligiblePaisa) : Infinity));
      for (const [i, l] of c.lines.entries()) await tx.claimLine.update({ where: { id: l.id }, data: { eligiblePaisa: BigInt(paid[i]), approvedPaisa: 0n, reasonCode: paid[i] < asm.lines[i].eligiblePaisa ? l.reasonCode : asm.lines[i].reasonCode } });
      await this.reroute(tx, c, paid.reduce((s, x) => s + x, 0), [...ctx.findings, ...asm.findings], now, cid, 'Rules run again');
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'claim.reassessed', entityType: 'claim', entityId: id, before: { eligible: num(c.eligiblePaisa) }, after: { eligible: paid.reduce((s, x) => s + x, 0) }, correlationId: cid });
      return this.claimDetailTx(tx, id);
    });
  }

  /** The examiner proposed it, a person accepted it: lines come down to the price agreed with the hospital. */
  async applyPriceCuts(tx: Tx, claimId: string, cuts: { lineId: string; eligiblePaisa: number }[], userId: string, now: Date, cid: string) {
    const found = await tx.claim.findUniqueOrThrow({ where: { id: claimId } });
    await lockPolicy(tx, found.policyId);
    const c = await tx.claim.findUniqueOrThrow({ where: { id: claimId }, include: { lines: true, tasks: true } });
    if (c.status !== 'APPROVAL_PENDING' || c.tasks.some((t) => t.status !== 'PENDING')) throw new ConflictException('This claim is already being approved; the lines can no longer change');
    let eligible = num(c.eligiblePaisa);
    for (const cut of cuts) {
      const l = c.lines.find((x) => x.id === cut.lineId);
      if (!l || cut.eligiblePaisa < 0 || cut.eligiblePaisa >= num(l.eligiblePaisa)) throw new BadRequestException('A cut must lower a line of this claim');
      await tx.claimLine.update({ where: { id: l.id }, data: { eligiblePaisa: BigInt(cut.eligiblePaisa), reasonCode: 'ABOVE_AGREED_PRICE' } });
      eligible -= num(l.eligiblePaisa) - cut.eligiblePaisa;
    }
    await this.reroute(tx, c, eligible, c.findings as unknown[], now, cid, 'Lowered to the prices agreed with the hospital', userId);
    return { eligiblePaisa: eligible };
  }
  private async reroute(tx: Tx, c: { id: string; tenantId: string; claimNo: string; policyId: string }, eligible: number, findings: unknown[], now: Date, cid: string, note: string, userId?: string) {
    const { roles, limitPaisa } = await this.authority.route(tx, c.tenantId, 'CLAIM', eligible);
    await tx.approvalTask.deleteMany({ where: { claimId: c.id } });
    await tx.claim.update({ where: { id: c.id }, data: { eligiblePaisa: BigInt(eligible), findings: json(findings), tasks: { create: this.tasks(c.tenantId, roles, limitPaisa) } } });
    await this.reserves.set(tx, c, eligible, { reason: note, decided: { type: 'RULE', ruleRef: 'reserve_follows_assessment' }, now, cid });
    await this.event(tx, c.tenantId, c.id, 'APPROVAL_PENDING', now, userId, `${note}; approval levels: ${roles.join(' > ')}`);
  }

  // ------------ a claim opened by a hospital admission ------------
  /** Opens an empty claim for a stay. The bill arrives later; the customer only says whether it is them. */
  async openForAdmission(tx: Tx, a: AuthContext, cid: string, adm: Admission, now: Date) {
    const policy = await tx.policy.findUniqueOrThrow({ where: { id: adm.policyId } });
    const claim = await this.insertClaim(tx, {
      a, cid, policy, memberId: adm.memberId, kind: 'CASHLESS', status: 'INTIMATED', lines: [], roles: [], lossDate: adm.admittedAt, diagnosis: adm.reason, providerOrgId: adm.hospitalOrgId, now,
      findings: adm.memberId ? [{ code: 'IDENTITY_BY_HOSPITAL', severity: 'INFO', message: 'Group member: the hospital checked the employee card.' }] : [],
      details: { admissionId: adm.id, admissionRef: adm.externalRef, patient: adm.memberName, confirmation: adm.memberId ? 'BY_HOSPITAL' : 'PENDING', summary: `Opened from a hospital admission: ${adm.reason}. Waiting for the bill.` },
    });
    await tx.admission.update({ where: { id: adm.id }, data: { status: 'CLAIM_OPENED', claimId: claim.id } });
    return claim;
  }

  /** "Yes, that is me" or "Not me". A denial closes the claim at once and calls a person. */
  async confirmStay(a: AuthContext, cid: string, id: string, mine: boolean) {
    const now = await this.clock.now();
    return this.prisma.withSystem('confirm hospital stay', async (tx) => {
      const party = await tx.party.findUnique({ where: { userId: a.userId } });
      const found = await tx.claim.findUnique({ where: { id } });
      const pol = found && party ? await tx.policy.findFirst({ where: { id: found.policyId, partyId: party.id } }) : null;
      if (!found || !pol) throw new NotFoundException('Claim not found');
      await lockPolicy(tx, pol.id);
      const c = await tx.claim.findUniqueOrThrow({ where: { id } }), d = c.details as Record<string, unknown>;
      if (d.confirmation !== 'PENDING') throw new ConflictException('This hospital stay needs no answer from you');
      await tx.claim.update({ where: { id }, data: { details: json({ ...d, confirmation: mine ? 'CONFIRMED' : 'DENIED' }) } });
      await this.event(tx, c.tenantId, id, mine ? 'CUSTOMER_CONFIRMED' : 'CUSTOMER_DENIED', now, a.userId);
      if (!mine) {
        await tx.fraudSignal.create({ data: { tenantId: c.tenantId, claimId: id, code: 'PATIENT_DENIED', severity: 'HIGH', explanation: 'The policyholder says this hospital stay is not theirs. Their card may have been misused.', detail: {} } });
        await tx.preAuth.updateMany({ where: { claimId: id, status: { in: ['REQUESTED', 'QUERY_RAISED', ...OPEN_PREAUTH] } }, data: { status: 'WITHDRAWN', decisionNote: 'The policyholder says this is not their stay' } });
        await tx.admission.updateMany({ where: { claimId: id }, data: { status: 'WAITING_PERSON' } });
        if (c.status === 'INTIMATED') {
          await this.reserves.set(tx, c, 0, { reason: 'Withdrawn by the policyholder', decided: { type: 'RULE', ruleRef: 'claim_withdrawn' }, now, cid });
          await tx.claim.update({ where: { id }, data: { status: 'WITHDRAWN', closedAt: now } });
          await this.event(tx, c.tenantId, id, 'WITHDRAWN', now, a.userId);
        }
      }
      await this.audit.record(tx, { tenantId: c.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: mine ? 'claim.stay_confirmed' : 'claim.stay_denied', entityType: 'claim', entityId: id, correlationId: cid });
      const { signals: _signals, ...view } = await this.claimDetailTx(tx, id);
      return view;
    });
  }

  /** The payee is the provider org (hospital/garage), the policyholder, or, for death claims, each nominee by share (remainder to the last). */
  private async createDisbursements(tx: Tx, c: { id: string; tenantId: string; policyId: string; kind: string; hospitalOrgId: string | null; lossDate: Date }, partyId: string | null, total: number, now: Date) {
    const nominees = c.kind === 'DEATH' ? await this.versions.nomineesAsOf(tx, c.policyId, c.lossDate, now) : [];
    if (nominees.length) {
      let left = total;
      for (const [i, n] of nominees.entries()) {
        const amt = i === nominees.length - 1 ? left : Math.floor((total * n.sharePct) / 100);
        left -= amt;
        await tx.disbursement.create({ data: { tenantId: c.tenantId, claimId: c.id, payeeType: 'NOMINEE', payeeRef: n.id, amountPaisa: BigInt(amt) } });
      }
      return;
    }
    const org = c.hospitalOrgId ? await tx.organization.findUnique({ where: { id: c.hospitalOrgId } }) : null;
    await tx.disbursement.create({ data: { tenantId: c.tenantId, claimId: c.id, payeeType: org?.type === 'GARAGE' ? 'GARAGE' : org ? 'HOSPITAL' : 'CUSTOMER', payeeRef: c.hospitalOrgId ?? partyId ?? 'unknown', amountPaisa: BigInt(total) } });
  }

  async reject(a: AuthContext, cid: string, id: string, reason: string) {
    const now = await this.clock.now();
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const c = await tx.claim.findUnique({ where: { id }, include: { tasks: { orderBy: { level: 'asc' } } } });
      if (!c) throw new NotFoundException('Claim not found');
      if (!['APPROVAL_PENDING', 'UNDER_REVIEW', 'INTIMATED'].includes(c.status)) throw new ConflictException(`Claim is ${c.status}`);
      const task = c.status === 'APPROVAL_PENDING' ? c.tasks.find((t) => t.status === 'PENDING') : undefined;
      // A claim that is still being assessed has no approval tasks yet: only a manager may close it.
      if (task) { if (!roleSatisfies(a.roles, task.requiredRole)) throw new ForbiddenException(`Authority limit: level ${task.level} needs ${task.requiredRole}`); }
      else if (!roleSatisfies(a.roles, 'CLAIMS_MANAGER')) throw new ForbiddenException('Only a claims manager can reject a claim that is still under review');
      if (task) await tx.approvalTask.update({ where: { id: task.id }, data: { status: 'REJECTED', decidedBy: a.userId, decidedAt: now, note: reason } });
      await tx.claim.update({ where: { id }, data: { status: 'REJECTED', closedAt: now } });
      await this.event(tx, c.tenantId, id, 'REJECTED', now, a.userId, reason);
      const decision = await this.records.decide(tx, { tenantId: c.tenantId, kind: 'CLAIM_REJECTION', subjectType: 'claim', subjectId: id, outcome: 'REJECTED', by: { type: 'PERSON', userId: a.userId, authority: task?.requiredRole ?? 'CLAIMS_MANAGER' }, at: now, amountPaisa: num(c.claimedPaisa), reason, evidenceIds: await this.records.evidenceIds(tx, 'claim', id) });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'claim.rejected', entityType: 'claim', entityId: id, reason, correlationId: cid });
      await this.reserves.set(tx, c, 0, { reason: 'Claim rejected', decided: decision.id, now, cid });
      await this.outbox.emit(tx, { tenantId: a.tenantId, type: 'ClaimRejected', payload: { claimId: id }, correlationId: cid });
      return this.claimDetailTx(tx, id);
    });
  }
  async claimDetailTx(tx: Tx, id: string) {
    const c = await tx.claim.findUniqueOrThrow({ where: { id }, include: { lines: true, events: { orderBy: { at: 'asc' } }, tasks: { orderBy: { level: 'asc' } }, disbursements: true } });
    return { ...this.view(c), signals: await tx.fraudSignal.findMany({ where: { claimId: id }, orderBy: { createdAt: 'asc' } }) };
  }

  // ------------ finance: maker instructs, a different checker releases ------------
  async disbursements(tenantId: string) { return this.prisma.withTenant(tenantId, async (tx) => (await tx.disbursement.findMany({ orderBy: { createdAt: 'desc' }, take: 200 })).map((d) => ({ ...d, amountPaisa: num(d.amountPaisa) }))); }

  async instruct(a: AuthContext, cid: string, id: string) {
    const now = await this.clock.now();
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const d = await tx.disbursement.findUnique({ where: { id }, include: { claim: { include: { tasks: true } } } });
      if (!d) throw new NotFoundException('Disbursement not found');
      if (d.status !== 'PENDING_INSTRUCTION') throw new ConflictException(`Disbursement is ${d.status}`);
      this.assertApproved(d.claim);
      await tx.disbursement.update({ where: { id }, data: { status: 'PENDING_RELEASE', makerUserId: a.userId } });
      if (d.claim.status !== 'PAYMENT_INSTRUCTED') {
        await tx.claim.update({ where: { id: d.claimId }, data: { status: 'PAYMENT_INSTRUCTED' } });
        await this.event(tx, d.tenantId, d.claimId, 'PAYMENT_INSTRUCTED', now, a.userId);
      }
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'disbursement.instructed', entityType: 'disbursement', entityId: id, after: { amount: num(d.amountPaisa) }, correlationId: cid });
      return { id, status: 'PENDING_RELEASE' };
    });
  }

  /** Hard rule: no payout without every approval level recorded against the authority matrix. */
  private assertApproved(c: { status: string; tasks: { status: string }[] }) {
    if (!['APPROVED', 'PAYMENT_INSTRUCTED'].includes(c.status) || c.tasks.length === 0 || c.tasks.some((t) => t.status !== 'APPROVED')) throw new ForbiddenException('No payout without a recorded approval at every authority level');
  }

  /** The second person says yes. The money then goes out; the claim is paid when the wallet or the bank confirms it. */
  async release(a: AuthContext, cid: string, id: string) {
    const now = await this.clock.now();
    const payoutId = await this.prisma.withTenant(a.tenantId!, async (tx) => {
      const d = await tx.disbursement.findUnique({ where: { id }, include: { claim: { include: { tasks: true } } } });
      if (!d) throw new NotFoundException('Disbursement not found');
      if (d.status !== 'PENDING_RELEASE') throw new ConflictException(`Disbursement is ${d.status}`);
      this.assertApproved(d.claim);
      if (d.makerUserId === a.userId) throw new ForbiddenException('Maker-checker: the releaser must differ from the person who instructed the payment');
      const u = await tx.disbursement.updateMany({ where: { id, status: 'PENDING_RELEASE' }, data: { status: 'SENDING', checkerUserId: a.userId } });
      if (!u.count) throw new ConflictException('Someone else has just released this payment');
      const party = d.payeeType === 'CUSTOMER' ? await tx.party.findUnique({ where: { id: d.payeeRef } }) : null, other = party ?? (d.payeeType === 'NOMINEE' ? await tx.nominee.findUnique({ where: { id: d.payeeRef } }) : await tx.organization.findUnique({ where: { id: d.payeeRef } }));
      const decision = await this.records.decide(tx, { tenantId: d.tenantId, kind: 'PAYMENT_RELEASE', subjectType: 'claim', subjectId: d.claimId, outcome: 'RELEASED', by: { type: 'PERSON', userId: a.userId, authority: 'FINANCE_CHECKER' }, at: now, amountPaisa: num(d.amountPaisa) });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'disbursement.released', entityType: 'disbursement', entityId: id, after: { amount: num(d.amountPaisa) }, correlationId: cid });
      return (await this.payouts.create(tx, { tenantId: d.tenantId, source: { type: 'disbursement', id }, amountPaisa: num(d.amountPaisa), title: `Claim ${d.claim.claimNo}`, decisionId: decision.id, at: now, partyId: party?.id, payeeName: party?.fullName ?? (other && 'name' in other ? other.name : d.payeeType) })).id;
    });
    const payout = await this.payouts.send(a.tenantId!, payoutId, cid);
    const d = await this.prisma.withTenant(a.tenantId!, (tx) => tx.disbursement.findUniqueOrThrow({ where: { id } }));
    return { id, status: d.status, providerRef: d.providerRef, payout };
  }

  /** The money has arrived: now it leaves our books, and the claim closes with its last payment. */
  private async paid(tx: Tx, p: Paid): Promise<Sms | null> {
    const d = await tx.disbursement.update({ where: { id: p.sourceId }, data: { status: 'RELEASED', providerRef: p.reference, releasedAt: p.at }, include: { claim: true } });
    const pol = await tx.policy.findUniqueOrThrow({ where: { id: d.claim.policyId } });
    await this.ledger.claimPaid(tx, { policyId: pol.id, tenantId: d.tenantId, at: p.at, cid: p.cid, ...(await this.versions.classify(tx, pol)) }, d.claimId, d.claim.claimNo, d.id, p.amountPaisa, p.decisionId);
    if (!(await tx.disbursement.count({ where: { claimId: d.claimId, status: { not: 'RELEASED' } } }))) {
      await tx.claim.update({ where: { id: d.claimId }, data: { status: 'PAID', closedAt: p.at } });
      await this.event(tx, d.tenantId, d.claimId, 'PAID', p.at, d.checkerUserId!, p.reference);
    }
    await this.outbox.emit(tx, { tenantId: d.tenantId, type: 'DisbursementSettled', payload: { claimId: d.claimId, providerRef: p.reference }, correlationId: p.cid });
    const party = d.payeeType === 'CUSTOMER' ? await tx.party.findUnique({ where: { id: d.payeeRef } }) : null;
    return party?.mobile ? { to: party.mobile, kind: 'CLAIM_PAID', body: `Rokkhok: claim ${d.claim.claimNo} paid ${tk(p.amountPaisa)}. (synthetic demo)` } : null;
  }

  /** Reconciliation: internal released payouts vs a provider settlement file. */
  async recon(a: AuthContext, settlement?: { providerRef: string; amountPaisa: number }[]) {
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const ours = await tx.disbursement.findMany({ where: { status: 'RELEASED' } });
      const file = settlement ?? ours.map((d) => ({ providerRef: d.providerRef!, amountPaisa: num(d.amountPaisa) }));
      const byRef = new Map(file.map((f) => [f.providerRef, f.amountPaisa]));
      const matched: string[] = [], amountMismatch: { providerRef: string; ours: number; theirs: number }[] = [], missingInFile: string[] = [];
      for (const d of ours) {
        const t = byRef.get(d.providerRef!);
        if (t === undefined) missingInFile.push(d.providerRef!); else if (t !== num(d.amountPaisa)) amountMismatch.push({ providerRef: d.providerRef!, ours: num(d.amountPaisa), theirs: t }); else matched.push(d.providerRef!);
      }
      const known = new Set(ours.map((d) => d.providerRef));
      const unexpected = file.filter((f) => !known.has(f.providerRef)).map((f) => f.providerRef);
      return { checked: ours.length, matched: matched.length, amountMismatch, missingInFile, unexpected, clean: !amountMismatch.length && !missingInFile.length && !unexpected.length };
    });
  }

  /** TAT, settlement ratio and SLA breaches (uses the business clock, so time travel shows breaches). */
  async metrics(tenantId: string) {
    const now = await this.clock.now(tenantId);
    return this.prisma.withTenant(tenantId, async (tx) => {
      const claims = await tx.claim.findMany({ select: { status: true, createdAt: true, closedAt: true, slaDueAt: true, approvedPaisa: true } });
      const by: Record<string, number> = {};
      for (const c of claims) by[c.status] = (by[c.status] ?? 0) + 1;
      const settled = (by.APPROVED ?? 0) + (by.PAYMENT_INSTRUCTED ?? 0) + (by.PAID ?? 0), decided = settled + (by.REJECTED ?? 0);
      const paid = claims.filter((c) => c.status === 'PAID' && c.closedAt);
      const avgHours = paid.length ? paid.reduce((s, c) => s + (c.closedAt!.getTime() - c.createdAt.getTime()), 0) / paid.length / 3600000 : null;
      const open = claims.filter((c) => !['PAID', 'REJECTED', 'WITHDRAWN'].includes(c.status));
      return { total: claims.length, byStatus: by, settlementRatio: decided ? settled / decided : null, avgTatHours: avgHours, slaHours: SLA_HOURS, slaBreaches: open.filter((c) => c.slaDueAt < now).length, openClaims: open.length, paidPaisa: claims.filter((c) => c.status === 'PAID').reduce((s, c) => s + num(c.approvedPaisa), 0) };
    });
  }
}
void ForbiddenException;
