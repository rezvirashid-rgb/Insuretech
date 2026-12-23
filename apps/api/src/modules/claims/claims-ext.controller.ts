import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, AuthContext, CorrelationId, RequireTenant, Roles } from '../../platform/http/auth-context';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { AuditService } from '../../platform/audit/audit.service';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { CATEGORIES, ComplaintsService } from './complaints.service';
import { MotorLifeService } from './motor-life.service';
import { NotFoundException } from '@nestjs/common';

const uuid = new ParseUUIDPipe();
const photo = z.object({ name: z.string().max(100), sha256: z.string().regex(/^[0-9a-f]{64}$/), phash: z.string().regex(/^[0-9a-f]{16}$/).optional(), takenAt: z.string().optional(), lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional() });
const paisa = z.number().int().min(1).max(100_000_000_00);
const fnol = z.object({ policyId: z.string().uuid(), lossDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/), description: z.string().min(5).max(1000), location: z.object({ lat: z.number(), lng: z.number() }).optional(), photos: z.array(photo).max(12).default([]), captureIds: z.array(z.string().uuid()).max(12).default([]), garageOrgId: z.string().uuid().optional(), payoutAccount: z.string().max(40).optional() }).refine((b) => b.photos.length + b.captureIds.length > 0, 'At least one photo is needed');
const survey = z.object({ assessedPaisa: paisa, notes: z.string().min(3).max(1000), photos: z.array(photo).max(12).default([]) });
const estimate = z.object({ items: z.array(z.object({ type: z.enum(['PART', 'LABOUR']), description: z.string().min(2).max(120), amountPaisa: paisa })).min(1).max(40) });
const death = z.object({ policyNumber: z.string().min(5).max(40), nomineeName: z.string().min(2).max(100), deathDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/), cause: z.string().min(2).max(200), documents: z.array(z.string().max(40)).max(10).default([]), payoutAccount: z.string().max(40).optional() });
const docs = z.object({ documents: z.array(z.string().max(40)).min(1).max(10) });
const invest = z.object({ outcome: z.enum(['CLEARED', 'REPUDIATED']), note: z.string().min(3).max(500) });
const complaint = z.object({ claimId: z.string().uuid().optional(), policyId: z.string().uuid().optional(), category: z.enum(CATEGORIES), description: z.string().min(5).max(1000) });
const progress = z.object({ note: z.string().max(500).optional() }).default({});
const resolveSignal = z.object({ outcome: z.enum(['FALSE_POSITIVE', 'CONFIRMED']), note: z.string().min(3).max(500) });
const STAFF = ['CLAIMS_OFFICER', 'CLAIMS_MANAGER'] as const;
const COMPLAINT_STAFF = ['CLAIMS_MANAGER', 'COMPLIANCE', 'INSURER_ADMIN', 'EXECUTIVE'] as const;

@Controller('v1/me')
export class CustomerClaimsExtController {
  constructor(private readonly motorLife: MotorLifeService, private readonly complaints: ComplaintsService, private readonly prisma: PrismaService) {}
  @Get('garages') @Roles('CUSTOMER')
  garages() { return this.prisma.withSystem('garage directory', (tx) => tx.organization.findMany({ where: { type: 'GARAGE' }, select: { id: true, name: true, nameBn: true }, orderBy: { name: 'asc' } })); }
  @Post('motor-claims') @HttpCode(201) @Roles('CUSTOMER')
  fnol(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(fnol)) b: z.output<typeof fnol>) { return this.motorLife.fnol(a, c, b); }
  @Post('death-claims') @HttpCode(201) @Roles('CUSTOMER')
  death(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(death)) b: z.infer<typeof death>) { return this.motorLife.fileDeath(a, c, b); }
  @Post('death-claims/:id/documents') @HttpCode(200) @Roles('CUSTOMER')
  docs(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(docs)) b: z.infer<typeof docs>) { return this.motorLife.addDeathDocs(a, c, id, b.documents); }
  @Post('complaints') @HttpCode(201) @Roles('CUSTOMER')
  raise(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(complaint)) b: z.infer<typeof complaint>) { return this.complaints.raise(a, c, b); }
  @Get('complaints') @Roles('CUSTOMER') mine(@Auth() a: AuthContext) { return this.complaints.mine(a); }
}

/** Surveyor and garage portals: each sees only the work assigned to its own organisation. */
@Controller('v1')
export class PartnerController {
  constructor(private readonly motorLife: MotorLifeService) {}
  @Get('surveyor/assignments') @Roles('SURVEYOR') assignments(@Auth() a: AuthContext) { return this.motorLife.surveyorAssignments(a); }
  @Post('surveyor/assignments/:id/report') @HttpCode(200) @Roles('SURVEYOR')
  report(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(survey)) b: z.infer<typeof survey>) { return this.motorLife.submitSurvey(a, c, id, b); }
  @Get('garage/claims') @Roles('GARAGE_USER') claims(@Auth() a: AuthContext) { return this.motorLife.garageClaims(a); }
  @Post('garage/claims/:id/estimate') @HttpCode(201) @Roles('GARAGE_USER')
  estimate(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(estimate)) b: z.infer<typeof estimate>) { return this.motorLife.submitEstimate(a, c, id, b.items); }
}

@Controller('v1/tenant')
@RequireTenant()
export class ClaimsOpsController {
  constructor(private readonly motorLife: MotorLifeService, private readonly complaints: ComplaintsService, private readonly prisma: PrismaService, private readonly audit: AuditService) {}
  @Post('claims/:id/assign-survey') @HttpCode(200) @Roles(...STAFF)
  assign(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string) { return this.motorLife.assignSurvey(a, c, id); }
  @Post('claims/:id/investigation') @HttpCode(200) @Roles('CLAIMS_MANAGER', 'HEAD_OF_UNDERWRITING')
  invest(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(invest)) b: z.infer<typeof invest>) { return this.motorLife.investigate(a, c, id, b); }

  @Get('fraud/queue') @Roles(...STAFF, 'COMPLIANCE')
  async queue(@Auth() a: AuthContext, @Query('status') status = 'OPEN') {
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const signals = await tx.fraudSignal.findMany({ where: { status }, orderBy: { createdAt: 'desc' }, take: 200 });
      const claims = await tx.claim.findMany({ where: { id: { in: signals.map((s) => s.claimId) } }, select: { id: true, claimNo: true, kind: true, status: true } });
      const m = new Map(claims.map((c) => [c.id, c]));
      return signals.map((s) => ({ ...s, claim: m.get(s.claimId) }));
    });
  }
  @Post('fraud/:id/resolve') @HttpCode(200) @Roles('CLAIMS_MANAGER', 'COMPLIANCE')
  resolve(@Auth() a: AuthContext, @CorrelationId() cid: string, @Param('id', uuid) id: string, @Body(new ZodPipe(resolveSignal)) b: z.infer<typeof resolveSignal>) {
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const s = await tx.fraudSignal.findUnique({ where: { id } });
      if (!s) throw new NotFoundException('Signal not found');
      const u = await tx.fraudSignal.update({ where: { id }, data: { status: b.outcome, resolvedBy: a.userId, resolution: b.note } });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: `fraud_signal.${b.outcome.toLowerCase()}`, entityType: 'fraud_signal', entityId: id, reason: b.note, correlationId: cid });
      return u;
    });
  }

  @Get('complaints') @Roles(...COMPLAINT_STAFF) list(@Auth() a: AuthContext) { return this.complaints.list(a.tenantId!); }
  @Post('complaints/escalate-overdue') @HttpCode(200) @Roles(...COMPLAINT_STAFF)
  overdue(@Auth() a: AuthContext, @CorrelationId() c: string) { return this.complaints.escalateOverdue(a, c); }
  @Post('complaints/:id/:action') @HttpCode(200) @Roles(...COMPLAINT_STAFF)
  act(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Param('action') action: string, @Body(new ZodPipe(progress)) b: z.infer<typeof progress>) {
    if (!['acknowledge', 'investigate', 'resolve', 'escalate'].includes(action)) throw new NotFoundException();
    return this.complaints.progress(a, c, id, action as never, b.note);
  }
}
