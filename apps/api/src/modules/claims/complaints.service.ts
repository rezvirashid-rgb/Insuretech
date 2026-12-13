import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { PrismaService } from '../../platform/prisma/prisma.service';

/** SLA hours per escalation level (illustrative; configurable per insurer later). */
export const COMPLAINT_SLA_HOURS = [72, 48, 24];
export const CATEGORIES = ['CLAIM_REJECTED', 'CLAIM_DELAY', 'PAYMENT', 'POLICY_SERVICE', 'MIS_SELLING', 'OTHER'] as const;
const OPEN = ['OPEN', 'ACKNOWLEDGED', 'INVESTIGATING', 'ESCALATED'];
const json = (v: unknown) => v as Prisma.InputJsonValue;

@Injectable()
export class ComplaintsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly outbox: OutboxService, private readonly clock: ClockService) {}

  async raise(a: AuthContext, cid: string, b: { claimId?: string; policyId?: string; category: string; description: string }) {
    const now = await this.clock.now();
    return this.prisma.withSystem('raise complaint', async (tx) => {
      const party = await tx.party.findUnique({ where: { userId: a.userId } });
      if (!party) throw new ForbiddenException('Only registered customers can raise complaints');
      const mine = (await tx.policy.findMany({ where: { partyId: party.id }, select: { id: true } })).map((p) => p.id);
      let tenantId: string | null = null; let policyId = b.policyId;
      if (b.claimId) {
        const c = await tx.claim.findFirst({ where: { id: b.claimId, OR: [{ policyId: { in: mine } }, { createdByUserId: a.userId }] } });
        if (!c) throw new NotFoundException('Claim not found');
        tenantId = c.tenantId; policyId = c.policyId;
        if (c.status === 'REJECTED') await tx.claim.update({ where: { id: c.id }, data: { details: json({ ...(c.details as object), appeal: true }) } });
      } else if (b.policyId) {
        const p = await tx.policy.findFirst({ where: { id: b.policyId, partyId: party.id } });
        if (!p) throw new NotFoundException('Policy not found');
        tenantId = p.tenantId;
      }
      if (!tenantId) throw new NotFoundException('Link the complaint to one of your claims or policies');
      const row = await tx.complaint.create({ data: { tenantId, partyId: party.id, claimId: b.claimId, policyId, category: b.category, description: b.description, slaDueAt: new Date(now.getTime() + COMPLAINT_SLA_HOURS[0] * 3600000), createdAt: now, history: json([{ at: now.toISOString(), status: 'OPEN', level: 1 }]) } });
      await this.audit.record(tx, { tenantId, actorUserId: a.userId, action: 'complaint.raised', entityType: 'complaint', entityId: row.id, after: { category: b.category, claimId: b.claimId }, correlationId: cid });
      await this.outbox.emit(tx, { tenantId, type: 'ComplaintRaised', payload: { complaintId: row.id }, correlationId: cid });
      return row;
    });
  }
  async mine(a: AuthContext) {
    return this.prisma.withSystem('my complaints', async (tx) => {
      const party = await tx.party.findUnique({ where: { userId: a.userId } });
      return party ? tx.complaint.findMany({ where: { partyId: party.id }, orderBy: { createdAt: 'desc' } }) : [];
    });
  }
  async list(tenantId: string) { return this.prisma.withTenant(tenantId, (tx) => tx.complaint.findMany({ orderBy: { createdAt: 'desc' }, take: 200 })); }

  async progress(a: AuthContext, cid: string, id: string, action: 'acknowledge' | 'investigate' | 'resolve' | 'escalate', note?: string) {
    const now = await this.clock.now();
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const c = await tx.complaint.findUnique({ where: { id } });
      if (!c) throw new NotFoundException('Complaint not found');
      if (!OPEN.includes(c.status)) throw new ConflictException(`Complaint is ${c.status}`);
      if (action === 'escalate' && c.level >= 3) throw new ConflictException('Already at the highest level');
      if (c.level >= 3 && !a.roles.some((r) => ['EXECUTIVE', 'COMPLIANCE'].includes(r))) throw new ForbiddenException('Level 3 complaints are handled by the CEO or Compliance');
      const status = action === 'acknowledge' ? 'ACKNOWLEDGED' : action === 'investigate' ? 'INVESTIGATING' : action === 'resolve' ? 'RESOLVED' : 'ESCALATED';
      const level = action === 'escalate' ? c.level + 1 : c.level;
      const hist = [...(c.history as any[]), { at: now.toISOString(), status, level, by: a.userId, note: note ?? null }];
      const u = await tx.complaint.update({ where: { id }, data: { status, level, history: json(hist), resolution: action === 'resolve' ? note ?? null : c.resolution, closedAt: action === 'resolve' ? now : null, slaDueAt: action === 'escalate' ? new Date(now.getTime() + COMPLAINT_SLA_HOURS[level - 1] * 3600000) : c.slaDueAt } });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: `complaint.${action}`, entityType: 'complaint', entityId: id, reason: note, correlationId: cid });
      return u;
    });
  }

  /** Escalates every open complaint whose SLA has lapsed (run on demand or by a scheduler; uses the business clock). */
  async escalateOverdue(a: AuthContext, cid: string) {
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const due = await tx.complaint.findMany({ where: { status: { in: OPEN }, slaDueAt: { lt: now }, level: { lt: 3 } } });
      for (const c of due) {
        const level = c.level + 1;
        await tx.complaint.update({ where: { id: c.id }, data: { status: 'ESCALATED', level, slaDueAt: new Date(now.getTime() + COMPLAINT_SLA_HOURS[level - 1] * 3600000), history: json([...(c.history as any[]), { at: now.toISOString(), status: 'ESCALATED', level, note: 'SLA breached: automatic escalation' }]) } });
        await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, action: 'complaint.auto_escalated', entityType: 'complaint', entityId: c.id, after: { level }, correlationId: cid });
        await this.outbox.emit(tx, { tenantId: a.tenantId, type: 'ComplaintEscalated', payload: { complaintId: c.id, level }, correlationId: cid });
      }
      return { escalated: due.length, ids: due.map((c) => c.id) };
    });
  }
}
