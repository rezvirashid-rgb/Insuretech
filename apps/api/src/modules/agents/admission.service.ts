import { ConflictException, HttpException, Injectable, Logger, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, type Admission } from '@prisma/client';
import { SmsPort } from '../../adapters/sms/sms.port';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { ClaimsService } from '../claims/claims.service';
import { tellPolicyholder } from './conversations/store';
import { AgentRuntime } from './runtime.service';
import { questionRequest, verifyQuestion } from './skills/question';

const AGENT = 'claim_concierge';

/** Idea 7: a hospital admission opens the claim. If the concierge may not act, the admission waits for a person; it is never lost. */
@Injectable()
export class AdmissionService {
  private readonly log = new Logger('Admissions');
  constructor(private readonly prisma: PrismaService, private readonly runtime: AgentRuntime, private readonly claims: ClaimsService, private readonly clock: ClockService, private readonly audit: AuditService, private readonly sms: SmsPort) {}

  async admit(a: AuthContext, cid: string, b: { ecardToken: string; externalRef: string; reason: string; admittedAt?: Date }) {
    const now = await this.clock.now(), admittedAt = b.admittedAt ?? now;
    if (admittedAt.getTime() > now.getTime() + 86400000) throw new UnprocessableEntityException('The admission date is in the future');
    const key = { hospitalOrgId_externalRef: { hospitalOrgId: a.orgId, externalRef: b.externalRef } };
    const first = await this.prisma.withSystem('hospital admission', async (tx) => {
      const { policy, memberId, memberName } = await this.claims.findByCard(tx, b.ecardToken);
      if (policy.line !== 'HEALTH') throw new UnprocessableEntityException('Not a health policy');
      const again = await tx.admission.findUnique({ where: key });
      if (again) return { adm: again, repeated: true, benefits: [], exclusions: [] };
      const ctx = await this.claims.policyContext(tx, policy.id, { at: admittedAt, now, memberId });
      if (ctx.status !== 'IN_FORCE' || !ctx.startsAt || ctx.startsAt > admittedAt || (ctx.endsAt && ctx.endsAt <= admittedAt)) throw new ConflictException('This card was not active on the admission date');
      const adm = await tx.admission.create({ data: { tenantId: policy.tenantId, policyId: policy.id, memberId, memberName, hospitalOrgId: a.orgId, externalRef: b.externalRef, reason: b.reason, admittedAt, status: 'WAITING_PERSON' } });
      await this.audit.record(tx, { tenantId: policy.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'admission.received', entityType: 'admission', entityId: adm.id, after: { externalRef: b.externalRef }, correlationId: cid });
      return { adm, repeated: false, benefits: ctx.coverages.map((c) => ({ code: c.code, name: c.name.en })), exclusions: ctx.definition.exclusions.map((x) => ({ code: x.code, name: x.text.en })) };
    }).catch(async (e) => {
      // The same message sent twice at once: the second one gets the first one's answer.
      if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')) throw e;
      return { adm: await this.prisma.withSystem('hospital admission', (tx) => tx.admission.findUniqueOrThrow({ where: key })), repeated: true, benefits: [], exclusions: [] };
    });
    if (!first.repeated) await this.open(a, cid, first.adm, first.benefits, first.exclusions, now);
    return this.prisma.withSystem('hospital admission', async (tx) => {
      const adm = await tx.admission.findUniqueOrThrow({ where: { id: first.adm.id } });
      const claim = adm.claimId ? await tx.claim.findUnique({ where: { id: adm.claimId }, select: { claimNo: true } }) : null;
      return { id: adm.id, status: adm.status, claimNo: claim?.claimNo ?? null, memberName: adm.memberName, repeated: first.repeated };
    });
  }

  private async open(a: AuthContext, cid: string, adm: Admission, benefits: { code: string; name: string }[], exclusions: { code: string; name: string }[], now: Date) {
    const subject = { type: 'admission', id: adm.id }, tenantId = adm.tenantId;
    try {
      const { runId, value } = await this.runtime.think({ agentCode: AGENT, tenantId, userId: a.userId, subject, cid }, questionRequest(adm.reason, benefits, exclusions), (f) => { const v = verifyQuestion(f, benefits, exclusions); return { value: v, confidence: v.confidence }; });
      const r = await this.prisma.withTenant(tenantId, (tx) => this.runtime.act(tx, { tenantId, agentCode: AGENT, runId, tool: 'open_admission_claim', input: { admissionId: adm.id, for: { userId: a.userId, orgId: a.orgId, orgType: a.orgType }, looksLike: value.exclusion ?? value.benefit }, subject, cid, now }));
      for (const m of r.sms ?? []) await this.sms.send(m);
    } catch (e) {
      if (!(e instanceof HttpException)) throw e;
      this.log.warn(`Admission ${adm.id} waits for a person: ${e.message}`);
    }
  }

  async hospitalList(a: AuthContext) {
    return this.prisma.withSystem('hospital admissions', async (tx) => {
      const rows = await tx.admission.findMany({ where: { hospitalOrgId: a.orgId }, orderBy: { createdAt: 'desc' }, take: 50 });
      const nos = new Map((await tx.claim.findMany({ where: { id: { in: rows.flatMap((r) => (r.claimId ? [r.claimId] : [])) } }, select: { id: true, claimNo: true } })).map((c) => [c.id, c.claimNo]));
      return rows.map((r) => ({ id: r.id, externalRef: r.externalRef, memberName: r.memberName, reason: r.reason, admittedAt: r.admittedAt, status: r.status, claimNo: nos.get(r.claimId ?? '') ?? null }));
    });
  }
  async waiting(tenantId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const rows = await tx.admission.findMany({ where: { status: 'WAITING_PERSON' }, orderBy: { createdAt: 'asc' }, take: 100 });
      const orgs = new Map((await tx.organization.findMany({ where: { id: { in: rows.map((r) => r.hospitalOrgId) } }, select: { id: true, name: true } })).map((o) => [o.id, o.name]));
      return rows.map((r) => ({ ...r, hospital: orgs.get(r.hospitalOrgId) ?? null, why: r.claimId ? 'The customer says this is not their stay' : 'The AI helper did not open a claim' }));
    });
  }
  /** A member of staff does by hand what the agent was not allowed to do. */
  async openByHand(a: AuthContext, cid: string, id: string) {
    const now = await this.clock.now(a.tenantId);
    const sms = await this.prisma.withTenant(a.tenantId!, async (tx) => {
      await tx.$queryRaw`SELECT id FROM admission WHERE id = ${id}::uuid FOR UPDATE`;
      const adm = await tx.admission.findUnique({ where: { id } });
      if (!adm) throw new NotFoundException('Admission not found');
      if (adm.claimId || adm.status !== 'WAITING_PERSON') throw new ConflictException('This admission has already been handled');
      return tellPolicyholder(tx, adm, await this.claims.openForAdmission(tx, a, cid, adm, now), { userId: a.userId });
    });
    for (const m of sms) await this.sms.send(m);
    return this.waiting(a.tenantId!);
  }
  async close(a: AuthContext, cid: string, id: string, reason: string) {
    await this.prisma.withTenant(a.tenantId!, async (tx) => {
      const n = await tx.admission.updateMany({ where: { id, status: 'WAITING_PERSON' }, data: { status: 'CLOSED' } });
      if (!n.count) throw new ConflictException('This admission is not waiting');
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'admission.closed', entityType: 'admission', entityId: id, reason, correlationId: cid });
    });
    return this.waiting(a.tenantId!);
  }
}
