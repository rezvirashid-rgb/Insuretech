import { Body, CanActivate, Controller, ExecutionContext, Get, HttpCode, Injectable, Param, ParseUUIDPipe, Post, UseGuards, createParamDecorator } from '@nestjs/common';
import { z } from 'zod';
import { CorrelationId, Public, Roles } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { PartnerService } from './partner.service';

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly svc: PartnerService) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest();
    req.apiClient = await this.svc.authenticate(req.headers['x-api-key'] as string | undefined);
    return true;
  }
}
const Client = createParamDecorator((_d: unknown, ctx: ExecutionContext) => ctx.switchToHttp().getRequest().apiClient as { id: string });
const uuid = new ParseUUIDPipe();
const nominee = z.object({ name: z.string().min(2).max(100), relation: z.string().min(2).max(30), sharePct: z.number().int().min(1).max(100), dob: z.string().optional(), appointeeName: z.string().max(100).optional() });
const quoteIn = z.object({ line: z.enum(['HEALTH', 'MOTOR', 'LIFE']), input: z.record(z.string(), z.unknown()) });
const bindIn = z.object({
  quoteId: z.string().uuid(),
  customer: z.object({ fullName: z.string().min(2).max(100), mobile: z.string().regex(/^\+8801\d{9}$/), nid: z.string().min(10).max(17), dob: z.string() }),
  insured: z.record(z.string(), z.unknown()).default({}), nominees: z.array(nominee).max(6).default([]), consentAccepted: z.boolean(), provider: z.enum(['BKASH', 'NAGAD', 'SSLCOMMERZ']).optional(),
});
const claimIn = z.object({ policyId: z.string().uuid(), customerMobile: z.string().regex(/^\+8801\d{9}$/), lossDate: z.string(), description: z.string().min(5).max(1000), photos: z.array(z.object({ name: z.string().max(100), sha256: z.string().regex(/^[0-9a-f]{64}$/), phash: z.string().regex(/^[0-9a-f]{16}$/).optional() })).min(1).max(12), garageOrgId: z.string().uuid().optional() });
const clientIn = z.object({ name: z.string().min(2).max(80), webhookUrl: z.string().url().optional() });

/** `/partner/v1`: authenticated by API key (not by user login). Each partner sees only the policies and claims it created. */
@Controller('partner/v1')
@Public()
@UseGuards(ApiKeyGuard)
export class PartnerController {
  constructor(private readonly svc: PartnerService) {}
  @Post('quotes') @HttpCode(200) quote(@Body(new ZodPipe(quoteIn)) b: z.infer<typeof quoteIn>) { return this.svc.quote(b.line, b.input); }
  @Post('policies') @HttpCode(201) bind(@Client() c: { id: string }, @CorrelationId() cid: string, @Body(new ZodPipe(bindIn)) b: z.infer<typeof bindIn>) { return this.svc.bind(c.id, cid, b); }
  @Get('policies/:id') policy(@Client() c: { id: string }, @Param('id', uuid) id: string) { return this.svc.policy(c.id, id); }
  @Post('claims') @HttpCode(201) claim(@Client() c: { id: string }, @CorrelationId() cid: string, @Body(new ZodPipe(claimIn)) b: z.infer<typeof claimIn>) { return this.svc.fileClaim(c.id, cid, b); }
  @Get('claims/:id') getClaim(@Client() c: { id: string }, @Param('id', uuid) id: string) { return this.svc.claim(c.id, id); }
  @Get('webhooks/deliveries') deliveries(@Client() c: { id: string }) { return this.svc.deliveries(c.id); }
}

@Controller('v1/admin')
export class PartnerAdminController {
  constructor(private readonly svc: PartnerService) {}
  @Post('api-clients') @HttpCode(201) @Roles('PLATFORM_ADMIN') create(@Body(new ZodPipe(clientIn)) b: z.infer<typeof clientIn>) { return this.svc.createClient(b.name, b.webhookUrl); }
  @Get('api-clients') @Roles('PLATFORM_ADMIN') list() { return this.svc.listClients(); }
  @Post('webhooks/deliver') @HttpCode(200) @Roles('PLATFORM_ADMIN') deliver() { return this.svc.retryNow(); }
}
