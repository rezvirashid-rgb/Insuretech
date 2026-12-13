import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { normalizeBdMobile } from '@rokkhok/shared';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AuditService } from '../../platform/audit/audit.service';
import { Auth, AuthContext, CorrelationId, RequireTenant, Roles } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { newUcid } from '../auth/auth.service';

const createPolicyholder = z.object({
  fullName: z.string().min(2).max(120),
  fullNameBn: z.string().max(120).optional(),
  mobile: z.string().optional(),
  insurerCustomerNo: z.string().min(3).max(40),
});
const AUDIT_ROLES = ['COMPLIANCE', 'INSURER_ADMIN', 'EXECUTIVE', 'PLATFORM_ADMIN'] as const;

/**
 * Insurer-scoped endpoints. Every query runs inside withTenant(), so Postgres RLS (not just
 * application filters) guarantees one insurer can never read or write another's rows.
 */
@Controller('v1/tenant')
@RequireTenant()
export class TenantController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly outbox: OutboxService) {}

  @Get('organizations')
  @Roles('INSURER_ADMIN', 'COMPLIANCE', 'EXECUTIVE')
  organizations(@Auth() a: AuthContext) {
    return this.prisma.withTenant(a.tenantId!, (tx) =>
      tx.organization.findMany({ select: { id: true, type: true, name: true, nameBn: true, tenantId: true }, orderBy: { name: 'asc' } }));
  }

  @Get('policyholders')
  @Roles('INSURER_ADMIN', 'UNDERWRITER', 'CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'COMPLIANCE', 'EXECUTIVE')
  async policyholders(@Auth() a: AuthContext) {
    const rows = await this.prisma.withTenant(a.tenantId!, (tx) =>
      tx.policyholderLink.findMany({ include: { party: { select: { ucid: true, fullName: true, fullNameBn: true } } }, orderBy: { createdAt: 'desc' } }));
    return rows.map((r) => ({ id: r.id, insurerCustomerNo: r.insurerCustomerNo, ucid: r.party.ucid, fullName: r.party.fullName, fullNameBn: r.party.fullNameBn }));
  }

  @Post('policyholders') @HttpCode(201)
  @Roles('INSURER_ADMIN', 'UNDERWRITER')
  async createPolicyholder(
    @Auth() a: AuthContext, @CorrelationId() cid: string,
    @Body(new ZodPipe(createPolicyholder)) b: z.infer<typeof createPolicyholder>,
  ) {
    const mobile = b.mobile ? normalizeBdMobile(b.mobile) : null;
    if (b.mobile && !mobile) throw new BadRequestException('Invalid Bangladeshi mobile number');
    try {
      return await this.prisma.withTenant(a.tenantId!, async (tx) => {
        // Party (UCID) is global: reuse it when the same mobile is already known to Rokkhok.
        const party = (mobile && (await tx.party.findFirst({ where: { mobile } })))
          || (await tx.party.create({ data: { ucid: newUcid(), fullName: b.fullName, fullNameBn: b.fullNameBn, mobile } }));
        const link = await tx.policyholderLink.create({ data: { tenantId: a.tenantId!, partyId: party.id, insurerCustomerNo: b.insurerCustomerNo } });
        await this.audit.record(tx, {
          tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'policyholder.created',
          entityType: 'policyholder_link', entityId: link.id, after: { ucid: party.ucid, insurerCustomerNo: b.insurerCustomerNo }, correlationId: cid,
        });
        await this.outbox.emit(tx, { tenantId: a.tenantId, type: 'PolicyholderCreated', payload: { linkId: link.id, ucid: party.ucid }, correlationId: cid });
        return { id: link.id, ucid: party.ucid, insurerCustomerNo: link.insurerCustomerNo };
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('Customer number or party already linked');
      throw e;
    }
  }

  @Get('audit/verify')
  @Roles(...AUDIT_ROLES)
  verifyAudit(@Auth() a: AuthContext, @Query('chain') _c?: string) {
    return this.prisma.withTenant(a.tenantId!, (tx) => this.audit.verify(tx, a.tenantId!));
  }

  @Get('audit')
  @Roles(...AUDIT_ROLES)
  auditTrail(@Auth() a: AuthContext, @Query('limit') limit = '50') {
    const take = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const rows = await tx.auditEvent.findMany({ orderBy: { seq: 'desc' }, take });
      return rows.map((r) => ({ seq: r.seq, action: r.action, entityType: r.entityType, entityId: r.entityId, actorUserId: r.actorUserId, createdAt: r.createdAt, hash: r.hash }));
    });
  }
}
