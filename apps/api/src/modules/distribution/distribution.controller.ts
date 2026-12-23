import { Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { Auth, AuthContext, CorrelationId, RequireTenant, Roles } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { COLUMNS, DashboardService, toCsv, type Section } from './dashboard.service';
import { DistributionService } from './distribution.service';
import { RenewalsService } from './renewals.service';

const uuid = new ParseUUIDPipe();
const nominee = z.object({ name: z.string().min(2).max(100), relation: z.string().min(2).max(30), sharePct: z.number().int().min(1).max(100), dob: z.string().optional(), appointeeName: z.string().max(100).optional() });
const sale = z.object({ customerMobile: z.string().regex(/^\+8801\d{9}$/), quoteId: z.string().uuid(), nid: z.string().min(10).max(17), dob: z.string(), insured: z.record(z.string(), z.unknown()).default({}), nominees: z.array(nominee).max(6).default([]), consentAccepted: z.boolean(), customerConfirmed: z.boolean() });
const pay = z.object({ provider: z.enum(['BKASH', 'NAGAD', 'SSLCOMMERZ']) });
const status = z.object({ status: z.enum(['ACTIVE', 'SUSPENDED']) });
const SELLERS = ['AGENT', 'BANK_RM', 'BROKER_USER'] as const;
const STAFF = ['INSURER_ADMIN', 'EXECUTIVE', 'COMPLIANCE'] as const;

/** Seller portals: life agent, bank RM (corporate agent), broker. None of these roles has any claims authority. */
@Controller('v1/intermediary')
export class IntermediaryController {
  constructor(private readonly svc: DistributionService) {}
  @Get('profile') @Roles(...SELLERS) profile(@Auth() a: AuthContext) { return this.svc.profile(a); }
  @Post('sales') @HttpCode(201) @Roles(...SELLERS)
  sale(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(sale)) b: z.infer<typeof sale>) { return this.svc.assistedSale(a, c, b); }
  @Post('sales/:id/pay') @HttpCode(201) @Roles(...SELLERS)
  pay(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(pay)) b: z.infer<typeof pay>) { return this.svc.startPayment(a, c, id, b.provider); }
  @Get('sales') @Roles(...SELLERS) sales(@Auth() a: AuthContext) { return this.svc.sales(a); }
  @Get('statement') @Roles(...SELLERS) statement(@Auth() a: AuthContext) { return this.svc.statement(a); }
}

@Controller('v1/tenant')
@RequireTenant()
export class DistributionAdminController {
  constructor(private readonly svc: DistributionService, private readonly renewals: RenewalsService, private readonly dash: DashboardService) {}
  @Get('intermediaries') @Roles(...STAFF) list(@Auth() a: AuthContext) { return this.svc.tenantIntermediaries(a.tenantId!); }
  @Get('commission-rules') @Roles(...STAFF) rules(@Auth() a: AuthContext) { return this.svc.rules(a.tenantId!); }
  @Post('intermediaries/:id/status') @HttpCode(200) @Roles('INSURER_ADMIN', 'COMPLIANCE')
  setStatus(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(status)) b: z.infer<typeof status>) { return this.svc.setStatus(a, c, id, b.status); }

  @Get('renewals') @Roles('INSURER_ADMIN', 'UNDERWRITER', 'HEAD_OF_UNDERWRITING', 'EXECUTIVE') due(@Auth() a: AuthContext, @Query('days') days?: string) { return this.renewals.due(a.tenantId!, Math.min(Number(days) || 45, 365)); }
  @Post('renewals/:policyId/offer') @HttpCode(201) @Roles('INSURER_ADMIN', 'UNDERWRITER', 'HEAD_OF_UNDERWRITING')
  offer(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('policyId', uuid) id: string) { return this.renewals.offer(a, c, id); }
  @Post('renewals/run-reminders') @HttpCode(200) @Roles('INSURER_ADMIN', 'HEAD_OF_UNDERWRITING')
  reminders(@Auth() a: AuthContext, @CorrelationId() c: string) { return this.renewals.runReminders(a, c); }
  @Post('renewals/sweep-expired') @HttpCode(200) @Roles('INSURER_ADMIN', 'HEAD_OF_UNDERWRITING')
  sweep(@Auth() a: AuthContext, @CorrelationId() c: string) { return this.renewals.sweepExpired(a, c); }

  @Get('dashboard') @Roles('EXECUTIVE', 'INSURER_ADMIN', 'COMPLIANCE') ceo(@Auth() a: AuthContext) { return this.dash.ceo(a.tenantId!); }
  @Get('regulatory/export') @Roles('COMPLIANCE', 'EXECUTIVE', 'INSURER_ADMIN')
  async export(@Auth() a: AuthContext, @CorrelationId() c: string, @Query('section') section = 'policies', @Query('format') format = 'json', @Res({ passthrough: true }) res: Response) {
    if (!['policies', 'claims', 'complaints'].includes(section)) throw new NotFoundException('Unknown section');
    const out = await this.dash.export(a, c, section as Section);
    if (format === 'csv') { res.setHeader('content-type', 'text/csv; charset=utf-8'); res.setHeader('content-disposition', `attachment; filename="${section}.csv"`); return toCsv(out.rows, COLUMNS[section]); }
    return out;
  }
}

@Controller('v1/me')
export class CustomerRenewalsController {
  constructor(private readonly renewals: RenewalsService) {}
  @Get('renewals') @Roles('CUSTOMER') mine(@Auth() a: AuthContext) { return this.renewals.mine(a); }
}

@Controller('v1/regulator')
export class RegulatorController {
  constructor(private readonly dash: DashboardService) {}
  @Get('stats') @Roles('REGULATOR_VIEWER') stats() { return this.dash.regulatorStats(); }
}
