import { Body, Controller, Delete, ForbiddenException, Get, Headers, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { env } from '../../platform/env';
import { Auth, AuthContext, CorrelationId, Public, RequireTenant, Roles } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { PROVIDERS } from './providers';
import { PurchaseService, sign } from './purchase.service';

const nominee = z.object({ name: z.string().min(2).max(100), relation: z.string().min(2).max(40), sharePct: z.number().int().min(1).max(100), dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), appointeeName: z.string().max(100).optional() });
const proposal = z.object({ quoteId: z.string().uuid(), nid: z.string(), dob: z.string(), insured: z.record(z.string(), z.unknown()).default({}), nominees: z.array(nominee).max(5).default([]), consentAccepted: z.boolean(), paymentFrequency: z.enum(['ANNUAL', 'SEMI_ANNUAL', 'QUARTERLY', 'MONTHLY']).optional() });
const pay = z.object({ provider: z.enum(PROVIDERS) });
const nominees = z.object({ nominees: z.array(nominee).max(5) });
const callbackBody = z.object({ providerRef: z.string(), status: z.enum(['SUCCESS', 'FAILED']), amount: z.number().int() });
const decide = z.object({ decision: z.enum(['ACCEPT', 'DECLINE']), reason: z.string().min(3).max(300) });
const group = z.object({ csv: z.string().min(5).max(60000), plan: z.enum(['BASIC', 'STANDARD', 'PREMIUM']).default('BASIC'), paymentFrequency: z.enum(['ANNUAL', 'QUARTERLY']).optional() });
const families = z.object({ csv: z.string().min(5).max(600000), code: z.string().max(60), area: z.string().max(60), payout: z.string().max(20), familiesAgreed: z.literal(true) });
const uuid = new ParseUUIDPipe();

/** Customer self-service: proposal, payment, my policies, free-look cancel, nominee endorsement, consent ledger. */
@Controller('v1/me')
export class CustomerController {
  constructor(private readonly svc: PurchaseService) {}
  @Post('proposals') @HttpCode(201) @Roles('CUSTOMER')
  propose(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(proposal)) b: z.infer<typeof proposal>) { return this.svc.propose(a, c, b); }
  @Get('policies') @Roles('CUSTOMER') list(@Auth() a: AuthContext) { return this.svc.myPolicies(a); }
  @Get('policies/:id') @Roles('CUSTOMER') one(@Auth() a: AuthContext, @Param('id', uuid) id: string) { return this.svc.myPolicy(a, id); }
  @Get('policies/:id/wording') @Roles('CUSTOMER') wording(@Auth() a: AuthContext, @Param('id', uuid) id: string) { return this.svc.myWording(a, id); }
  @Post('policies/:id/pay') @HttpCode(201) @Roles('CUSTOMER')
  pay(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(pay)) b: z.infer<typeof pay>) { return this.svc.createPayment(a, c, id, b.provider); }
  @Post('policies/:id/cancel') @HttpCode(200) @Roles('CUSTOMER')
  cancel(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string) { return this.svc.freeLookCancel(a, c, id); }
  @Put('policies/:id/nominees') @Roles('CUSTOMER')
  nominees(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(nominees)) b: z.infer<typeof nominees>) { return this.svc.changeNominees(a, c, id, b.nominees); }
  @Get('consents') @Roles('CUSTOMER') consents(@Auth() a: AuthContext) { return this.svc.consents(a); }
  @Delete('consents/:id') @Roles('CUSTOMER') revoke(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string) { return this.svc.revokeConsent(a, c, id); }
}

/** Provider callbacks (signature-checked), the demo payment simulator, and the public policy verifier. */
@Controller('v1')
export class PaymentsController {
  constructor(private readonly svc: PurchaseService) {}
  @Public() @Post('payments/callbacks/:provider') @HttpCode(200)
  callback(@Param('provider') provider: string, @Headers('x-signature') sig: string | undefined, @CorrelationId() c: string, @Body(new ZodPipe(callbackBody)) b: z.infer<typeof callbackBody>) { return this.svc.callback(provider, b, sig, c); }

  /** Demo only: stands in for the customer completing payment on the provider's page. */
  @Public() @Post('demo/payments/:providerRef/complete') @HttpCode(200)
  async simulate(@Param('providerRef') ref: string, @Body() body: { status?: 'SUCCESS' | 'FAILED' }, @CorrelationId() c: string) {
    if (!env().DEMO_MODE) throw new NotFoundException();
    const provider = ref.split('-')[0];
    const amount = await this.svc.amountOf(ref);
    const status = body?.status === 'FAILED' ? 'FAILED' : 'SUCCESS';
    return this.svc.callback(provider, { providerRef: ref, status, amount }, sign(ref, status, amount), c);
  }

  @Public() @Get('public/policies/verify/:number') verify(@Param('number') n: string) { return this.svc.verify(n); }
}

/** Insurer back-office: policy register, underwriting referrals, and corporate group enrolment. */
@Controller('v1/tenant')
@RequireTenant()
export class PolicyAdminController {
  constructor(private readonly svc: PurchaseService) {}
  @Get('policies') @Roles('INSURER_ADMIN', 'UNDERWRITER', 'HEAD_OF_UNDERWRITING', 'CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'COMPLIANCE', 'EXECUTIVE')
  policies(@Auth() a: AuthContext) { return this.svc.tenantPolicies(a.tenantId!); }
  @Get('underwriting/queue') @Roles('UNDERWRITER', 'HEAD_OF_UNDERWRITING')
  queue(@Auth() a: AuthContext) { return this.svc.uwQueue(a.tenantId!); }
  @Post('underwriting/:id/decide') @HttpCode(200) @Roles('UNDERWRITER', 'HEAD_OF_UNDERWRITING')
  decide(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(decide)) b: z.infer<typeof decide>) { return this.svc.uwDecide(a, c, id, b.decision, b.reason); }

  @Post('group-policies') @HttpCode(201) @Roles('CORPORATE_HR')
  group(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(group)) b: z.infer<typeof group>) { return this.svc.createGroup(a, c, b.csv, b.plan, b.paymentFrequency); }
  @Post('group-policies/:id/pay') @HttpCode(201) @Roles('CORPORATE_HR')
  groupPay(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(pay)) b: z.infer<typeof pay>) { return this.svc.payGroup(a, c, id, b.provider); }
  @Post('family-policies') @HttpCode(201) @Roles('CORPORATE_HR')
  families(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(families)) b: z.infer<typeof families>) { return this.svc.createFamilies(a, c, b); }
  @Get('family-policies') @Roles('CORPORATE_HR') myFamilies(@Auth() a: AuthContext) { return this.svc.myFamilies(a); }
  @Get('group-policies') @Roles('CORPORATE_HR') groups(@Auth() a: AuthContext) { return this.svc.myGroups(a); }
  @Get('group-policies/:id/members') @Roles('CORPORATE_HR')
  members(@Auth() a: AuthContext, @Param('id', uuid) id: string) { return this.svc.groupMembers(a, id); }
}
void ForbiddenException;
