import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { PolicyVersionService } from '../ledger/policy-version.service';
import { RecordsService } from '../ledger/records.service';
import { CaptureService } from './capture.service';
import { ClaimsService } from './claims.service';
import { FraudService } from './fraud.service';
import { AuthorityService } from './authority.service';
import { MOTOR_FIRST_RESERVE, ReserveService } from './reserve.service';
import { assessClaim } from './rules';

const json = (v: unknown) => v as Prisma.InputJsonValue;
const num = (b: bigint | number) => Number(b);
export const DEATH_DOCS = ['DEATH_CERTIFICATE', 'NOMINEE_NID', 'CLAIM_FORM'];
const CONTESTABLE_DAYS = 730;
const LABOUR_CAP = 15_000_00; // illustrative single labour line cap (Tk 15,000)

export interface Photo { name: string; sha256: string; phash?: string; takenAt?: string; lat?: number; lng?: number }
export interface LossIn { policyId: string; lossDate: string; description: string; location?: { lat: number; lng: number }; photos: Photo[]; captureIds?: string[]; garageOrgId?: string; payoutAccount?: string }
export interface EstItem { type: 'PART' | 'LABOUR'; description: string; amountPaisa: number }

@Injectable()
export class MotorLifeService {
  constructor(private readonly captures: CaptureService, private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly outbox: OutboxService, private readonly clock: ClockService, private readonly claims: ClaimsService, private readonly fraud: FraudService,
    private readonly versions: PolicyVersionService, private readonly records: RecordsService,
    private readonly authority: AuthorityService, private readonly reserves: ReserveService) {}

  private async ownedPolicy(tx: Tx, userId: string, policyId: string) {
    const party = await tx.party.findUnique({ where: { userId } });
    const pol = party && (await tx.policy.findFirst({ where: { id: policyId, partyId: party.id } }));
    if (!pol) throw new NotFoundException('Policy not found');
    return { pol, party: party! };
  }
  private async event(tx: Tx, tenantId: string, claimId: string, status: string, at: Date, actor?: string, note?: string) { await tx.claimEvent.create({ data: { tenantId, claimId, status, at, actorUserId: actor, note } }); }

  // ================= MOTOR =================
  /** FNOL: customer reports a loss with geotagged, timestamped photos. Creates the claim and screens for fraud signals. */
  async fnol(a: AuthContext, cid: string, b: LossIn) {
    const now = await this.clock.now();
    return this.prisma.withSystem('motor fnol', async (tx) => this.claims.claimDetailTx(tx, (await this.reportLoss(tx, a, cid, b, now)).id));
  }
  /** Also used by the claim concierge, inside the transaction of its approved action. */
  async reportLoss(tx: Tx, a: AuthContext, cid: string, b: LossIn, now: Date) {
    const { pol, party } = await this.ownedPolicy(tx, a.userId, b.policyId);
    if (pol.line !== 'MOTOR') throw new UnprocessableEntityException('Not a motor policy');
    const { status } = await this.claims.policyContext(tx, pol.id, { at: new Date(b.lossDate), now });
    if (status !== 'IN_FORCE') throw new ConflictException(`Policy was ${status} on the date of loss`);
    if (b.garageOrgId) { const g = await tx.organization.findFirst({ where: { id: b.garageOrgId, type: 'GARAGE' } }); if (!g) throw new NotFoundException('Garage not found'); }
    const claim = await this.claims.insertClaim(tx, {
      a, cid, policy: pol, kind: 'MOTOR', lines: [], findings: [], status: 'UNDER_REVIEW', roles: [], lossDate: new Date(b.lossDate), providerOrgId: b.garageOrgId, now, reservePaisa: MOTOR_FIRST_RESERVE,
      details: { description: b.description, location: b.location ?? null, photos: b.photos, photoHashes: b.photos.map((p) => p.sha256), photoPhashes: b.photos.flatMap((p) => (p.phash ? [p.phash] : [])), payoutAccount: b.payoutAccount ?? null, vehicle: (pol.insured as any)?.registration ?? null },
      fraud: { photoHashes: b.photos.map((p) => p.sha256), photoPhashes: b.photos.flatMap((p) => (p.phash ? [p.phash] : [])), payoutAccount: b.payoutAccount, partyId: party.id },
    });
    await this.captures.attach(tx, a, cid, claim, b.captureIds ?? []);
    return claim;
  }

  /** Insurer assigns the least-loaded surveyor firm (round-robin). */
  async assignSurvey(a: AuthContext, cid: string, claimId: string) {
    const now = await this.clock.now();
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const c = await tx.claim.findUnique({ where: { id: claimId } });
      if (!c || c.kind !== 'MOTOR') throw new NotFoundException('Motor claim not found');
      if (await tx.surveyAssignment.findUnique({ where: { claimId } })) throw new ConflictException('Surveyor already assigned');
      const firms = await tx.organization.findMany({ where: { type: 'SURVEYOR_FIRM' }, orderBy: { name: 'asc' } });
      if (!firms.length) throw new NotFoundException('No surveyor firms');
      const loads = await Promise.all(firms.map(async (f) => ({ f, n: await tx.surveyAssignment.count({ where: { surveyorOrgId: f.id } }) })));
      const pick = loads.sort((x, y) => x.n - y.n)[0].f;
      const sa = await tx.surveyAssignment.create({ data: { tenantId: c.tenantId, claimId, surveyorOrgId: pick.id } });
      await this.event(tx, c.tenantId, claimId, 'SURVEYOR_ASSIGNED', now, a.userId, pick.name);
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'survey.assigned', entityType: 'claim', entityId: claimId, after: { surveyor: pick.name }, correlationId: cid });
      return { id: sa.id, surveyorOrgId: pick.id, surveyor: pick.name };
    });
  }

  async surveyorAssignments(a: AuthContext) {
    return this.prisma.withSystem('surveyor list', async (tx) => {
      const rows = await tx.surveyAssignment.findMany({ where: { surveyorOrgId: a.orgId }, orderBy: { createdAt: 'desc' } });
      const claims = await tx.claim.findMany({ where: { id: { in: rows.map((r) => r.claimId) } }, select: { id: true, claimNo: true, lossDate: true, details: true } });
      const m = new Map(claims.map((c) => [c.id, c]));
      return rows.map((r) => ({ id: r.id, status: r.status, claimNo: m.get(r.claimId)?.claimNo, lossDate: m.get(r.claimId)?.lossDate, description: (m.get(r.claimId)?.details as any)?.description, location: (m.get(r.claimId)?.details as any)?.location, assessedPaisa: r.assessedPaisa ? num(r.assessedPaisa) : null }));
    });
  }

  async submitSurvey(a: AuthContext, cid: string, id: string, b: { assessedPaisa: number; notes: string; photos: Photo[] }) {
    const now = await this.clock.now();
    return this.prisma.withSystem('survey report', async (tx) => {
      const sa = await tx.surveyAssignment.findFirst({ where: { id, surveyorOrgId: a.orgId } });
      if (!sa) throw new NotFoundException('Assignment not found');
      if (sa.status !== 'ASSIGNED') throw new ConflictException('Report already submitted');
      await tx.surveyAssignment.update({ where: { id }, data: { status: 'SUBMITTED', assessedPaisa: BigInt(b.assessedPaisa), report: json({ notes: b.notes, photos: b.photos, geotagged: b.photos.filter((p) => p.lat !== undefined).length }), submittedAt: now } });
      await this.records.addEvidence(tx, [
        { tenantId: sa.tenantId, subjectType: 'claim', subjectId: sa.claimId, kind: 'SURVEY', source: 'surveyor_firm', capturedAt: now, detail: { assessedPaisa: b.assessedPaisa, notes: b.notes }, userId: a.userId },
        ...b.photos.map((p) => ({ tenantId: sa.tenantId, subjectType: 'claim', subjectId: sa.claimId, kind: 'PHOTO' as const, source: 'surveyor_firm', sha256: p.sha256, capturedAt: p.takenAt, lat: p.lat, lng: p.lng, detail: { name: p.name, phash: p.phash ?? null }, userId: a.userId })),
      ]);
      await this.event(tx, sa.tenantId, sa.claimId, 'SURVEY_SUBMITTED', now, a.userId);
      await this.audit.record(tx, { tenantId: sa.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'survey.submitted', entityType: 'claim', entityId: sa.claimId, after: { assessed: b.assessedPaisa }, correlationId: cid });
      await this.tryFinaliseMotor(tx, a, cid, sa.claimId, now);
      return { id, status: 'SUBMITTED' };
    });
  }

  async garageClaims(a: AuthContext) {
    return this.prisma.withSystem('garage claims', async (tx) => {
      const claims = await tx.claim.findMany({ where: { hospitalOrgId: a.orgId, kind: 'MOTOR' }, include: { disbursements: true }, orderBy: { createdAt: 'desc' }, take: 100 });
      const est = await tx.garageEstimate.findMany({ where: { claimId: { in: claims.map((c) => c.id) } } });
      return claims.map((c) => ({ id: c.id, claimNo: c.claimNo, status: c.status, description: (c.details as any)?.description, vehicle: (c.details as any)?.vehicle, estimateSubmitted: est.some((e) => e.claimId === c.id), approvedPaisa: num(c.approvedPaisa), paymentStatus: c.disbursements[0]?.status ?? null }));
    });
  }

  async submitEstimate(a: AuthContext, cid: string, claimId: string, items: EstItem[]) {
    const now = await this.clock.now();
    return this.prisma.withSystem('garage estimate', async (tx) => {
      const c = await tx.claim.findFirst({ where: { id: claimId, hospitalOrgId: a.orgId, kind: 'MOTOR' } });
      if (!c) throw new NotFoundException('Claim not found');
      if (await tx.garageEstimate.findUnique({ where: { claimId } })) throw new ConflictException('Estimate already submitted');
      const parts = items.filter((i) => i.type === 'PART').reduce((s, i) => s + i.amountPaisa, 0), labour = items.filter((i) => i.type === 'LABOUR').reduce((s, i) => s + i.amountPaisa, 0);
      await tx.garageEstimate.create({ data: { tenantId: c.tenantId, claimId, garageOrgId: a.orgId, partsPaisa: BigInt(parts), labourPaisa: BigInt(labour), items: json(items) } });
      await this.records.addEvidence(tx, [{ tenantId: c.tenantId, subjectType: 'claim', subjectId: claimId, kind: 'ESTIMATE', source: 'garage', capturedAt: now, detail: { partsPaisa: parts, labourPaisa: labour }, userId: a.userId }]);
      await this.event(tx, c.tenantId, claimId, 'ESTIMATE_SUBMITTED', now, a.userId);
      await this.audit.record(tx, { tenantId: c.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'garage.estimate_submitted', entityType: 'claim', entityId: claimId, after: { parts, labour }, correlationId: cid });
      await this.tryFinaliseMotor(tx, a, cid, claimId, now);
      return { claimId, partsPaisa: parts, labourPaisa: labour };
    });
  }

  /** When both the survey report and the garage estimate exist: tariff check, rules, authority matrix, approval pending. */
  private async tryFinaliseMotor(tx: Tx, a: AuthContext, cid: string, claimId: string, now: Date) {
    const sa = await tx.surveyAssignment.findUnique({ where: { claimId } });
    const est = await tx.garageEstimate.findUnique({ where: { claimId } });
    if (!sa || sa.status !== 'SUBMITTED' || !est) return;
    const c = await tx.claim.findUniqueOrThrow({ where: { id: claimId } });
    if (c.status !== 'UNDER_REVIEW') return;
    const pol = await tx.policy.findUniqueOrThrow({ where: { id: c.policyId } });
    const ctx = await this.claims.policyContext(tx, pol.id, { at: c.lossDate, now });
    const estimate = num(est.partsPaisa) + num(est.labourPaisa), assessed = num(sa.assessedPaisa!);
    const asm = assessClaim({ coverages: ctx.coverages, policyStatus: ctx.status, policyStartsAt: ctx.startsAt, policyEndsAt: ctx.endsAt, lossDate: c.lossDate, utilisedPaisa: 0, possibleDuplicate: false, lines: [{ benefit: 'OWN_DAMAGE', description: 'Repair', amountPaisa: Math.min(estimate, assessed) }] });
    const eligible = asm.eligiblePaisa;
    const adjusted = estimate > assessed;
    const outliers: { code: string; severity: 'LOW' | 'MEDIUM' | 'HIGH'; explanation: string }[] = [];
    if (estimate > assessed * 1.2) outliers.push({ code: 'TARIFF_OUTLIER', severity: 'MEDIUM', explanation: `Garage estimate (Tk ${estimate / 100}) is more than 20% above the surveyor's assessment (Tk ${assessed / 100}).` });
    const bigLabour = (est.items as unknown as EstItem[]).filter((i) => i.type === 'LABOUR' && i.amountPaisa > LABOUR_CAP);
    if (bigLabour.length) outliers.push({ code: 'LABOUR_OUTLIER', severity: 'MEDIUM', explanation: `Labour line(s) above the Tk ${LABOUR_CAP / 100} tariff cap: ${bigLabour.map((i) => i.description).join(', ')}.` });
    const { roles, limitPaisa } = await this.authority.route(tx, c.tenantId, 'CLAIM', eligible);
    await tx.claimLine.create({ data: { tenantId: c.tenantId, claimId, benefit: 'OWN_DAMAGE', description: 'Repair (garage estimate)', claimedPaisa: BigInt(estimate), eligiblePaisa: BigInt(eligible), reasonCode: adjusted ? 'SURVEY_ADJUSTMENT' : asm.lines[0].reasonCode } });
    await tx.approvalTask.createMany({ data: roles.map((r, i) => ({ tenantId: c.tenantId, claimId, level: i + 1, requiredRole: r, limitPaisa: limitPaisa === null ? null : BigInt(limitPaisa) })) });
    await this.reserves.set(tx, c, eligible, { reason: 'Damage assessed', decided: { type: 'RULE', ruleRef: 'reserve_follows_assessment' }, now, cid });
    await tx.claim.update({ where: { id: claimId }, data: { status: 'APPROVAL_PENDING', claimedPaisa: BigInt(estimate), eligiblePaisa: BigInt(eligible), findings: json(asm.findings),
      details: json({ ...(c.details as object), summary: `Estimate Tk ${estimate / 100}; surveyor assessed Tk ${assessed / 100}; ${asm.eligiblePaisa / 100} eligible after deductible and limits.`, estimatePaisa: estimate, assessedPaisa: assessed }) } });
    await this.event(tx, c.tenantId, claimId, 'APPROVAL_PENDING', now, undefined, `Approval levels: ${roles.join(' > ')}`);
    if (outliers.length) await this.fraud.evaluate(tx, { claimId, tenantId: c.tenantId, policyId: pol.id, partyId: pol.partyId, lossDate: c.lossDate, policyStartsAt: pol.startsAt, extra: outliers });
    await this.audit.record(tx, { tenantId: c.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'claim.motor_finalised', entityType: 'claim', entityId: claimId, after: { estimate, assessed, eligible }, correlationId: cid });
  }

  // ================= LIFE =================
  async fileDeath(a: AuthContext, cid: string, b: { policyNumber: string; nomineeName: string; deathDate: string; cause: string; documents: string[]; payoutAccount?: string }) {
    const now = await this.clock.now();
    return this.prisma.withSystem('death claim', async (tx) => {
      const pol = await tx.policy.findUnique({ where: { number: b.policyNumber } });
      if (!pol || pol.line !== 'LIFE') throw new NotFoundException('Life policy not found');
      const death = new Date(b.deathDate);
      const nominees = await this.versions.nomineesAsOf(tx, pol.id, death, now);
      const nominee = nominees.find((n) => n.name.trim().toLowerCase() === b.nomineeName.trim().toLowerCase());
      if (!nominee) throw new ForbiddenException('The claimant is not a registered nominee on this policy');
      const { status, input } = await this.claims.policyContext(tx, pol.id, { at: death, now });
      if (status !== 'IN_FORCE' || !pol.startsAt || death < pol.startsAt || (pol.endsAt && death > pol.endsAt)) throw new UnprocessableEntityException('The policy was not in force on the date of death');
      if (await tx.claim.findFirst({ where: { policyId: pol.id, kind: 'DEATH', status: { notIn: ['REJECTED', 'WITHDRAWN'] } } })) throw new ConflictException('A death claim already exists for this policy');
      const days = (death.getTime() - pol.startsAt.getTime()) / 86400000;
      const contestable = days < CONTESTABLE_DAYS;
      const missing = DEATH_DOCS.filter((d) => !b.documents.includes(d));
      const claim = await this.claims.insertClaim(tx, {
        a, cid, policy: pol, kind: 'DEATH', lines: [], status: 'INTIMATED', roles: [], lossDate: death, now, diagnosis: b.cause, reservePaisa: Number(input.sumAssured),
        findings: [...(missing.length ? [{ code: 'DOCS_PENDING', severity: 'BLOCK', message: `Missing documents: ${missing.join(', ')}` }] : []), ...(contestable ? [{ code: 'CONTESTABLE', severity: 'WARN', message: 'Death within 2 years of inception: investigation required before approval.' }] : [])],
        details: { claimant: nominee.name, nomineeId: nominee.id, documents: b.documents, contestable, investigation: contestable ? 'PENDING' : 'NOT_REQUIRED', payoutAccount: b.payoutAccount ?? null },
        fraud: { payoutAccount: b.payoutAccount },
      });
      await this.advanceDeath(tx, a, cid, claim.id, now);
      return this.claims.claimDetailTx(tx, claim.id);
    });
  }

  async addDeathDocs(a: AuthContext, cid: string, claimId: string, docs: string[]) {
    const now = await this.clock.now();
    return this.prisma.withSystem('death docs', async (tx) => {
      const c = await tx.claim.findFirst({ where: { id: claimId, createdByUserId: a.userId, kind: 'DEATH' } });
      if (!c) throw new NotFoundException('Claim not found');
      if (c.status !== 'INTIMATED') throw new ConflictException(`Claim is ${c.status}`);
      const d = c.details as any;
      await tx.claim.update({ where: { id: claimId }, data: { details: json({ ...d, documents: [...new Set([...(d.documents ?? []), ...docs])] }) } });
      await this.records.addEvidence(tx, docs.filter((x) => !(d.documents ?? []).includes(x)).map((name) => ({ tenantId: c.tenantId, subjectType: 'claim', subjectId: claimId, kind: 'DOCUMENT' as const, source: 'customer', detail: { name }, userId: a.userId })));
      await this.audit.record(tx, { tenantId: c.tenantId, actorUserId: a.userId, action: 'claim.documents_added', entityType: 'claim', entityId: claimId, after: { docs }, correlationId: cid });
      await this.advanceDeath(tx, a, cid, claimId, now);
      return this.claims.claimDetailTx(tx, claimId);
    });
  }

  async investigate(a: AuthContext, cid: string, claimId: string, b: { outcome: 'CLEARED' | 'REPUDIATED'; note: string }) {
    const now = await this.clock.now();
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const c = await tx.claim.findUnique({ where: { id: claimId } });
      if (!c || c.kind !== 'DEATH') throw new NotFoundException('Death claim not found');
      const d = c.details as any;
      if (d.investigation !== 'PENDING') throw new ConflictException('No investigation is pending');
      await tx.claim.update({ where: { id: claimId }, data: { details: json({ ...d, investigation: b.outcome, investigationNote: b.note, investigatedBy: a.userId }) } });
      await this.event(tx, c.tenantId, claimId, `INVESTIGATION_${b.outcome}`, now, a.userId, b.note);
      const decision = { tenantId: c.tenantId, subjectType: 'claim', subjectId: claimId, by: { type: 'PERSON' as const, userId: a.userId, authority: 'CLAIMS_MANAGER' }, at: now, reason: b.note, evidenceIds: await this.records.evidenceIds(tx, 'claim', claimId) };
      await this.records.decide(tx, { ...decision, kind: 'CLAIM_INVESTIGATION', outcome: b.outcome });
      if (b.outcome === 'REPUDIATED') { const r = await this.records.decide(tx, { ...decision, kind: 'CLAIM_REJECTION', outcome: 'REJECTED' }); await this.reserves.set(tx, c, 0, { reason: 'Claim rejected', decided: r.id, now, cid }); }
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: `claim.investigation_${b.outcome.toLowerCase()}`, entityType: 'claim', entityId: claimId, reason: b.note, correlationId: cid });
      if (b.outcome === 'REPUDIATED') { await tx.claim.update({ where: { id: claimId }, data: { status: 'REJECTED', closedAt: now } }); await this.event(tx, c.tenantId, claimId, 'REJECTED', now, a.userId, b.note); }
      else await this.advanceDeath(tx, a, cid, claimId, now);
      return this.claims.claimDetailTx(tx, claimId);
    });
  }

  /** Moves a death claim to approval once documents are complete and any contestability investigation is cleared. */
  private async advanceDeath(tx: Tx, a: AuthContext, cid: string, claimId: string, now: Date) {
    const c = await tx.claim.findUniqueOrThrow({ where: { id: claimId } });
    const d = c.details as any;
    if (!['INTIMATED', 'UNDER_REVIEW'].includes(c.status)) return;
    if (DEATH_DOCS.some((x) => !(d.documents as string[]).includes(x))) return;
    if (!['NOT_REQUIRED', 'CLEARED'].includes(d.investigation)) { await tx.claim.update({ where: { id: claimId }, data: { status: 'UNDER_REVIEW' } }); await this.event(tx, c.tenantId, claimId, 'UNDER_REVIEW', now, undefined, 'Contestable: investigation required'); return; }
    const pol = await tx.policy.findUniqueOrThrow({ where: { id: c.policyId } });
    const { input } = await this.claims.policyContext(tx, pol.id, { at: c.lossDate, now });
    const sum = Number(input.sumAssured);
    const roles = ['CLAIMS_MANAGER', 'EXECUTIVE'];
    await tx.claimLine.create({ data: { tenantId: c.tenantId, claimId, benefit: 'DEATH', description: 'Death benefit (sum assured)', claimedPaisa: BigInt(sum), eligiblePaisa: BigInt(sum) } });
    await tx.approvalTask.createMany({ data: roles.map((r, i) => ({ tenantId: c.tenantId, claimId, level: i + 1, requiredRole: r })) });
    await this.reserves.set(tx, c, sum, { reason: 'Documents complete', decided: { type: 'RULE', ruleRef: 'reserve_follows_assessment' }, now, cid });
    await tx.claim.update({ where: { id: claimId }, data: { status: 'APPROVAL_PENDING', claimedPaisa: BigInt(sum), eligiblePaisa: BigInt(sum), details: json({ ...d, summary: `Death benefit Tk ${sum / 100} payable to nominees by share after two-level approval.` }) } });
    await this.event(tx, c.tenantId, claimId, 'APPROVAL_PENDING', now, undefined, `Approval levels: ${roles.join(' > ')}`);
  }
}
void BadRequestException;
