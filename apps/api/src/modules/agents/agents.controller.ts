import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, CorrelationId, RequireTenant, Roles, type AuthContext } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { AgentsService } from './agents.service';
import { DocumentReaderService } from './document-reader.service';
import { PolicyExplainerService } from './policy-explainer.service';

const uuid = new ParseUUIDPipe();
const paisa = z.number().int().min(1).max(100_000_000_00);
const readBill = z.object({ billText: z.string().min(10).max(20_000) });
const confirmBill = z.object({ actionId: z.string().uuid(), lines: z.array(z.object({ benefit: z.string().min(2).max(60), description: z.string().min(2).max(200), amountPaisa: paisa })).min(1).max(60) });
const ask = z.object({ question: z.string().trim().min(3).max(500), onDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).transform((s) => new Date(`${s}T06:00:00Z`)).refine((d) => !Number.isNaN(d.getTime()), 'Not a date').optional() });
const askQuote = z.object({ question: z.string().trim().min(3).max(500), afterDays: z.number().int().min(0).max(364).optional() });
const reason = z.object({ reason: z.string().min(3).max(300) });
const note = z.object({ note: z.string().min(3).max(300) });
const change = z.object({
  level: z.number().int().min(0).max(3).optional(), limitPaisa: z.number().int().min(0).max(100_000_000_00).optional(), dailyBudgetMicroUsd: z.number().int().min(0).max(1_000_000_000).optional(),
  licenceExpiresAt: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Not a date').transform((s) => new Date(s)).optional(), reason: z.string().min(3).max(300),
});
const VIEWERS = ['EXECUTIVE', 'COMPLIANCE', 'INSURER_ADMIN', 'CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'PRODUCT_MANAGER', 'HEAD_OF_UNDERWRITING', 'FINANCE_MAKER', 'FINANCE_CHECKER'] as const;

@Controller('v1/tenant/agents')
@RequireTenant()
export class AgentsController {
  constructor(private readonly svc: AgentsService) {}
  @Get() @Roles(...VIEWERS) cards(@Auth() a: AuthContext) { return this.svc.cards(a.tenantId!); }
  @Get('runs') @Roles(...VIEWERS) runs(@Auth() a: AuthContext, @Query('agent') code?: string) { return this.svc.runs(a.tenantId!, code); }
  @Get('actions') @Roles(...VIEWERS) actions(@Auth() a: AuthContext, @Query('status') s?: string) { return this.svc.actions(a.tenantId!, s); }
  @Post('actions/:id/approve') @HttpCode(200) @Roles(...VIEWERS)
  approve(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(note)) b: z.output<typeof note>) { return this.svc.decide(a, c, id, true, b.note); }
  @Post('actions/:id/reject') @HttpCode(200) @Roles(...VIEWERS)
  reject(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(note)) b: z.output<typeof note>) { return this.svc.decide(a, c, id, false, b.note); }
  @Post(':code/suspend') @HttpCode(200) @Roles(...VIEWERS)
  suspend(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('code') code: string, @Body(new ZodPipe(reason)) b: z.output<typeof reason>) { return this.svc.suspend(a, c, code, b.reason); }
  @Post(':code/resume') @HttpCode(200) @Roles('EXECUTIVE')
  resume(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('code') code: string, @Body(new ZodPipe(reason)) b: z.output<typeof reason>) { return this.svc.resume(a, c, code, b.reason); }
  @Post(':code/evaluate') @HttpCode(200) @Roles('EXECUTIVE', 'COMPLIANCE')
  evaluate(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('code') code: string) { return this.svc.evaluate(a, c, code); }
  @Patch(':code') @Roles('EXECUTIVE')
  change(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('code') code: string, @Body(new ZodPipe(change)) b: z.output<typeof change>) { return this.svc.change(a, c, code, b); }
}

@Controller('v1/hospital/preauths')
export class BillReadingController {
  constructor(private readonly reader: DocumentReaderService) {}
  @Post(':id/read-bill') @HttpCode(200) @Roles('HOSPITAL_DESK')
  read(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(readBill)) b: z.output<typeof readBill>) { return this.reader.read(a, c, id, b.billText); }
  @Post(':id/confirm-bill') @HttpCode(201) @Roles('HOSPITAL_DESK')
  confirm(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(confirmBill)) b: z.output<typeof confirmBill>) { return this.reader.confirm(a, c, id, b); }
}

/** "Would I be paid?" before buying, on a quote the customer is looking at. */
@Controller('v1/me/quotes')
export class QuoteQuestionController {
  constructor(private readonly explainer: PolicyExplainerService) {}
  @Post(':id/ask') @HttpCode(200) @Roles('CUSTOMER')
  ask(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(askQuote)) b: z.output<typeof askQuote>) { return this.explainer.askQuote(a, c, id, b); }
}

@Controller('v1/me/policies')
export class CoverQuestionController {
  constructor(private readonly explainer: PolicyExplainerService) {}
  @Post(':id/ask') @HttpCode(200) @Roles('CUSTOMER')
  ask(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(ask)) b: z.output<typeof ask>) { return this.explainer.ask(a, c, id, b); }
}
