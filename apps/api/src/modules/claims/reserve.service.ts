import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { LedgerService } from '../ledger/ledger.service';
import { PolicyVersionService } from '../ledger/policy-version.service';
import { RecordsService, type DecisionActor } from '../ledger/records.service';

/** Until a motor loss has been assessed nobody knows its size, so every new one starts with the same amount. */
export const MOTOR_FIRST_RESERVE = 50_000_00;

/** What we expect an open claim to cost (ADR-016). Rows are only added; the ledger follows each one. */
@Injectable()
export class ReserveService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly clock: ClockService, private readonly ledger: LedgerService, private readonly versions: PolicyVersionService, private readonly records: RecordsService) {}

  async current(tx: Tx, claimId: string) { return Number((await tx.claimReserve.aggregate({ where: { claimId }, _sum: { changePaisa: true } }))._sum.changePaisa ?? 0); }

  /** Moves the reserve to `target`. `decided` is a decision already taken (an approval) or who decides now. */
  async set(tx: Tx, c: { id: string; tenantId: string; claimNo: string; policyId: string }, target: number, o: { reason: string; decided: string | DecisionActor; now: Date; cid: string }) {
    const change = target - (await this.current(tx, c.id));
    if (change === 0) return null;
    const decisionId = typeof o.decided === 'string' ? o.decided
      : (await this.records.decide(tx, { tenantId: c.tenantId, kind: 'CLAIM_RESERVE', subjectType: 'claim', subjectId: c.id, outcome: 'RESERVE_SET', by: o.decided, at: o.now, amountPaisa: target, reason: o.reason })).id;
    const r = await tx.claimReserve.create({ data: { tenantId: c.tenantId, claimId: c.id, changePaisa: BigInt(change), afterPaisa: BigInt(target), reason: o.reason, decisionId, createdAt: o.now } });
    const pol = await tx.policy.findUniqueOrThrow({ where: { id: c.policyId } });
    await this.ledger.reserveChanged(tx, { policyId: pol.id, tenantId: c.tenantId, at: o.now, cid: o.cid, ...(await this.versions.classify(tx, pol)) }, c.id, c.claimNo, change, r.id, decisionId);
    return r;
  }

  async history(tx: Tx, claimId: string) { return (await tx.claimReserve.findMany({ where: { claimId }, orderBy: { createdAt: 'asc' } })).map((r) => ({ at: r.createdAt, changePaisa: Number(r.changePaisa), afterPaisa: Number(r.afterPaisa), reason: r.reason })); }

  /** A manager who knows more than the rule may change the estimate. It never changes what is paid. */
  async change(a: AuthContext, cid: string, claimId: string, paisa: number, reason: string) {
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const c = await tx.claim.findUnique({ where: { id: claimId } });
      if (!c) throw new NotFoundException('Claim not found');
      if (!['INTIMATED', 'UNDER_REVIEW', 'APPROVAL_PENDING'].includes(c.status)) throw new ConflictException(`Claim is ${c.status}; its reserve is closed`);
      await this.set(tx, c, paisa, { reason, decided: { type: 'PERSON', userId: a.userId, authority: 'CLAIMS_MANAGER' }, now, cid });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'claim.reserve_changed', entityType: 'claim', entityId: claimId, after: { reservePaisa: paisa }, reason, correlationId: cid });
      return { claimId, reservePaisa: paisa, history: await this.history(tx, claimId) };
    });
  }
}
