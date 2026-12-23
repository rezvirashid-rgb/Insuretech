import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { RecordsService } from '../ledger/records.service';
import { bandFor, checkBands, DEFAULT_BANDS, type AuthorityScope, type Band } from './rules';

/**
 * Approval limits as a setting with two signatures (ADR-016). One person proposes, an executive decides, and nobody
 * decides their own proposal; the database checks that too. A claim keeps the levels it was given when it was filed.
 */
@Injectable()
export class AuthorityService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly clock: ClockService, private readonly records: RecordsService) {}

  async bands(tx: Tx, tenantId: string, scope: AuthorityScope): Promise<Band[]> {
    const m = await tx.authorityMatrix.findFirst({ where: { tenantId, scope, status: 'ACTIVE' } });
    return m ? (m.bands as unknown as Band[]) : DEFAULT_BANDS[scope];
  }
  /** The signatures an amount needs. The limit is written only when one signature is enough. */
  async route(tx: Tx, tenantId: string, scope: AuthorityScope, paisa: number) {
    const b = bandFor(await this.bands(tx, tenantId, scope), paisa);
    return { roles: b.roles, limitPaisa: b.roles.length === 1 ? b.uptoPaisa : null };
  }

  async list(tenantId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const rows = await tx.authorityMatrix.findMany({ orderBy: [{ scope: 'asc' }, { versionNo: 'desc' }] });
      const names = new Map((await tx.user.findMany({ where: { id: { in: rows.flatMap((r) => [r.proposedByUserId, r.decidedByUserId ?? r.proposedByUserId]) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      return rows.map((r) => ({ ...r, proposedBy: names.get(r.proposedByUserId) ?? null, decidedBy: r.decidedByUserId ? names.get(r.decidedByUserId) ?? null : null }));
    });
  }

  async propose(a: AuthContext, cid: string, b: { scope: AuthorityScope; bands: Band[]; reason: string }) {
    const errors = checkBands(b.scope, b.bands);
    if (errors.length) throw new BadRequestException({ message: errors[0], errors });
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      if (await tx.authorityMatrix.count({ where: { scope: b.scope, status: 'PROPOSED' } })) throw new ConflictException('Another change is already waiting for a decision');
      const last = await tx.authorityMatrix.findFirst({ where: { scope: b.scope }, orderBy: { versionNo: 'desc' } });
      const m = await tx.authorityMatrix.create({ data: { tenantId: a.tenantId!, scope: b.scope, versionNo: (last?.versionNo ?? 0) + 1, bands: b.bands as unknown as Prisma.InputJsonValue, status: 'PROPOSED', reason: b.reason, proposedByUserId: a.userId } });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'authority.proposed', entityType: 'authority_matrix', entityId: m.id, after: { scope: b.scope, bands: b.bands }, reason: b.reason, correlationId: cid });
      return m;
    });
  }

  async decide(a: AuthContext, cid: string, id: string, accept: boolean, note: string) {
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const m = await tx.authorityMatrix.findUnique({ where: { id } });
      if (!m) throw new NotFoundException('Proposal not found');
      if (m.status !== 'PROPOSED') throw new ConflictException(`This proposal is ${m.status}`);
      if (m.proposedByUserId === a.userId) throw new ForbiddenException('Nobody may approve their own change of limits');
      if (accept) await tx.authorityMatrix.updateMany({ where: { scope: m.scope, status: 'ACTIVE' }, data: { status: 'RETIRED' } });
      const u = await tx.authorityMatrix.update({ where: { id }, data: { status: accept ? 'ACTIVE' : 'REJECTED', decidedByUserId: a.userId, decidedAt: now } });
      await this.records.decide(tx, { tenantId: a.tenantId!, kind: 'AUTHORITY_CHANGE', subjectType: 'authority_matrix', subjectId: id, outcome: accept ? 'APPROVED' : 'REFUSED', by: { type: 'PERSON', userId: a.userId, authority: 'EXECUTIVE' }, at: now, reason: note });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: accept ? 'authority.approved' : 'authority.refused', entityType: 'authority_matrix', entityId: id, reason: note, correlationId: cid });
      return u;
    });
  }
}
