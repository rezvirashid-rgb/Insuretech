import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, AuthContext, CorrelationId, RequireTenant, Roles } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { PROVIDERS } from '../purchase/providers';
import { BillingService } from './billing.service';
import { EndorsementService } from './endorsement.service';

const uuid = new ParseUUIDPipe();
const pay = z.object({ provider: z.enum(PROVIDERS) });
const cover = z.object({ plan: z.string().max(40).optional(), spouse: z.boolean().optional(), children: z.number().int().min(0).max(10).optional() }).strict();
const members = z.object({ add: z.array(z.object({ memberNo: z.string().min(1).max(40), name: z.string().min(2).max(100), age: z.number().int().min(18).max(65) })).max(200).default([]), remove: z.array(z.string().max(40)).max(200).default([]) });
const decide = z.object({ decision: z.enum(['ACCEPT', 'DECLINE']), reason: z.string().min(3).max(300) });

@Controller('v1/me')
export class CustomerBillingController {
  constructor(private readonly billing: BillingService, private readonly changes: EndorsementService) {}
  @Get('policies/:id/billing') @Roles('CUSTOMER', 'CORPORATE_HR')
  statement(@Auth() a: AuthContext, @Param('id', uuid) id: string) { return this.billing.statement(a, id); }
  @Post('obligations/:id/pay') @HttpCode(201) @Roles('CUSTOMER', 'CORPORATE_HR')
  pay(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(pay)) b: z.infer<typeof pay>) { return this.billing.payObligation(a, c, id, b.provider); }
  /** Shows the price of a change. Nothing is saved. */
  @Post('policies/:id/changes/preview') @HttpCode(200) @Roles('CUSTOMER')
  preview(@Auth() a: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(cover)) b: z.infer<typeof cover>) { return this.changes.preview(a, id, { type: 'COVER', input: b }); }
  @Post('policies/:id/changes') @HttpCode(201) @Roles('CUSTOMER')
  change(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(cover)) b: z.infer<typeof cover>) { return this.changes.request(a, c, id, { type: 'COVER', input: b }); }
}

/** Company HR: people joining and leaving during the year. */
@Controller('v1/tenant/group-policies')
@RequireTenant()
export class GroupChangeController {
  constructor(private readonly changes: EndorsementService) {}
  @Post(':id/changes/preview') @HttpCode(200) @Roles('CORPORATE_HR')
  preview(@Auth() a: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(members)) b: z.infer<typeof members>) { return this.changes.preview(a, id, { type: 'MEMBERS', ...b }); }
  @Post(':id/changes') @HttpCode(201) @Roles('CORPORATE_HR')
  change(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(members)) b: z.infer<typeof members>) { return this.changes.request(a, c, id, { type: 'MEMBERS', ...b }); }
}

@Controller('v1/tenant')
@RequireTenant()
export class BillingAdminController {
  constructor(private readonly billing: BillingService, private readonly changes: EndorsementService) {}
  @Get('billing') @Roles('FINANCE_MAKER', 'FINANCE_CHECKER', 'INSURER_ADMIN', 'EXECUTIVE', 'COMPLIANCE')
  overview(@Auth() a: AuthContext) { return this.billing.overview(a.tenantId!); }
  /** The daily billing job. A scheduler calls it in production; here a person can start it. */
  @Post('billing/run') @HttpCode(200) @Roles('FINANCE_MAKER', 'INSURER_ADMIN')
  run(@Auth() a: AuthContext, @CorrelationId() c: string) { return this.billing.run(a.tenantId!, c, a.userId); }
  @Get('refunds') @Roles('FINANCE_MAKER', 'FINANCE_CHECKER', 'COMPLIANCE', 'EXECUTIVE')
  refunds(@Auth() a: AuthContext) { return this.billing.refunds(a.tenantId!); }
  @Post('refunds/:id/instruct') @HttpCode(200) @Roles('FINANCE_MAKER')
  instruct(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string) { return this.billing.refundStep(a, c, id, 'instruct'); }
  @Post('refunds/:id/release') @HttpCode(200) @Roles('FINANCE_CHECKER')
  release(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string) { return this.billing.refundStep(a, c, id, 'release'); }
  @Get('policy-changes') @Roles('UNDERWRITER', 'HEAD_OF_UNDERWRITING')
  referred(@Auth() a: AuthContext) { return this.changes.referred(a.tenantId!); }
  @Post('policy-changes/:id/decide') @HttpCode(200) @Roles('UNDERWRITER', 'HEAD_OF_UNDERWRITING')
  decide(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(decide)) b: z.infer<typeof decide>) { return this.changes.decide(a, c, id, b.decision, b.reason); }
}
