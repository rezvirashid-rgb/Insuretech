import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, AuthContext, CorrelationId, RequireTenant, Roles } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { ClaimsService } from './claims.service';

const uuid = new ParseUUIDPipe();
const paisa = z.number().int().min(1).max(100_000_000_00);
const line = z.object({ benefit: z.string().min(2).max(60), description: z.string().min(2).max(200), amountPaisa: paisa });
const eligibility = z.object({ ecardToken: z.string().min(8).max(64) });
const preauth = z.object({ ecardToken: z.string().min(8).max(64), diagnosis: z.string().min(2).max(200), estimatePaisa: paisa, admissionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/).optional(), services: z.array(line).min(1).max(30) });
const bill = z.object({ lines: z.array(line).min(1).max(60), statedTotalPaisa: paisa.optional() });
const reimb = z.object({ policyId: z.string().uuid(), hospitalName: z.string().min(2).max(120), diagnosis: z.string().min(2).max(200), admissionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}/), lines: z.array(line).min(1).max(60), statedTotalPaisa: paisa.optional() });
const decidePa = z.object({ decision: z.enum(['APPROVE', 'PARTIAL', 'DENY', 'QUERY']), approvedPaisa: z.number().int().optional(), note: z.string().min(3).max(300) });
const approve = z.object({ note: z.string().max(300).optional(), overrideNote: z.string().max(300).optional(), lines: z.array(z.object({ lineId: z.string().uuid(), approvedPaisa: z.number().int().min(0) })).optional() });
const stay = z.object({ isMe: z.boolean() });
const reject = z.object({ reason: z.string().min(3).max(300) });
const reconBody = z.object({ settlement: z.array(z.object({ providerRef: z.string(), amountPaisa: z.number().int() })).optional() }).default({});
const CLAIM_STAFF = ['CLAIMS_OFFICER', 'CLAIMS_MANAGER'] as const;
const READERS = [...CLAIM_STAFF, 'FINANCE_MAKER', 'FINANCE_CHECKER', 'COMPLIANCE', 'EXECUTIVE', 'INSURER_ADMIN'] as const;

/** Hospital desk: sees only what it submitted. Identity and hospital scope come from the session, never the body. */
@Controller('v1/hospital')
export class HospitalController {
  constructor(private readonly svc: ClaimsService) {}
  @Post('eligibility') @HttpCode(200) @Roles('HOSPITAL_DESK')
  eligibility(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(eligibility)) b: z.infer<typeof eligibility>) { return this.svc.eligibility(a, c, b.ecardToken); }
  @Post('preauths') @HttpCode(201) @Roles('HOSPITAL_DESK')
  request(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(preauth)) b: z.infer<typeof preauth>) { return this.svc.requestPreAuth(a, c, b); }
  @Get('preauths') @Roles('HOSPITAL_DESK') list(@Auth() a: AuthContext) { return this.svc.hospitalPreAuths(a); }
  @Post('preauths/:id/final-bill') @HttpCode(201) @Roles('HOSPITAL_DESK')
  finalBill(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(bill)) b: z.infer<typeof bill>) { return this.svc.finalBill(a, c, id, b); }
  @Get('claims') @Roles('HOSPITAL_DESK') claims(@Auth() a: AuthContext) { return this.svc.hospitalClaims(a); }
}

@Controller('v1/me/claims')
export class CustomerClaimsController {
  constructor(private readonly svc: ClaimsService) {}
  @Post() @HttpCode(201) @Roles('CUSTOMER')
  file(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(reimb)) b: z.infer<typeof reimb>) { return this.svc.reimbursement(a, c, b); }
  @Get() @Roles('CUSTOMER') list(@Auth() a: AuthContext) { return this.svc.myClaims(a); }
  /** The customer answers one question about a claim opened by a hospital admission. */
  @Post(':id/confirm-stay') @HttpCode(200) @Roles('CUSTOMER')
  confirm(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(stay)) b: z.infer<typeof stay>) { return this.svc.confirmStay(a, c, id, b.isMe); }
}

@Controller('v1/tenant')
@RequireTenant()
export class ClaimsAdminController {
  constructor(private readonly svc: ClaimsService) {}
  @Get('preauths') @Roles(...READERS) preauths(@Auth() a: AuthContext) { return this.svc.tenantPreAuths(a.tenantId!); }
  @Post('preauths/:id/decide') @HttpCode(200) @Roles(...CLAIM_STAFF)
  decidePa(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(decidePa)) b: z.infer<typeof decidePa>) { return this.svc.decidePreAuth(a, c, id, b); }

  @Get('claims') @Roles(...READERS) claims(@Auth() a: AuthContext, @Query('status') s?: string) { return this.svc.tenantClaims(a.tenantId!, s); }
  @Get('claims/metrics') @Roles(...READERS) metrics(@Auth() a: AuthContext) { return this.svc.metrics(a.tenantId!); }
  @Get('claims/:id') @Roles(...READERS) one(@Auth() a: AuthContext, @Param('id', uuid) id: string) { return this.svc.claimDetail(a.tenantId!, id); }
  @Post('claims/:id/approve') @HttpCode(200) @Roles('CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'EXECUTIVE')
  approve(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(approve)) b: z.infer<typeof approve>) { return this.svc.approve(a, c, id, b); }
  @Post('claims/:id/reject') @HttpCode(200) @Roles('CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'EXECUTIVE')
  reject(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(reject)) b: z.infer<typeof reject>) { return this.svc.reject(a, c, id, b.reason); }

  @Post('claims/:id/reassess') @HttpCode(200) @Roles(...CLAIM_STAFF)
  reassess(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string) { return this.svc.reassess(a, c, id); }

  @Get('disbursements') @Roles('FINANCE_MAKER', 'FINANCE_CHECKER', 'COMPLIANCE', 'EXECUTIVE') disb(@Auth() a: AuthContext) { return this.svc.disbursements(a.tenantId!); }
  @Post('disbursements/:id/instruct') @HttpCode(200) @Roles('FINANCE_MAKER')
  instruct(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string) { return this.svc.instruct(a, c, id); }
  @Post('disbursements/:id/release') @HttpCode(200) @Roles('FINANCE_CHECKER')
  release(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string) { return this.svc.release(a, c, id); }
  @Post('recon/run') @HttpCode(200) @Roles('FINANCE_MAKER', 'FINANCE_CHECKER', 'COMPLIANCE')
  recon(@Auth() a: AuthContext, @Body(new ZodPipe(reconBody)) b: z.infer<typeof reconBody>) { return this.svc.recon(a, b.settlement); }
}
