import { Body, Controller, Get, Global, HttpCode, Module, NotFoundException, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { env } from '../../platform/env';
import { Auth, AuthContext, Public, RequireTenant, Roles } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { ClimateService } from './climate.service';
import { ClimateEventService } from './event.service';
import { ClimateReachService } from './reach.service';
import { ClaimsModule } from '../claims/claims.module';
import { CorrelationId } from '../../platform/http/auth-context';

const pretend = z.object({ station: z.string().max(60), metric: z.enum(['LEVEL', 'FLOODED', 'SHAKING']), kind: z.enum(['MEASURED', 'FORECAST']).optional(), source: z.string().max(60).optional(), value: z.number().int().min(0).max(5000).nullable(), doubtful: z.boolean().optional() });

@Controller('v1/tenant/climate')
@RequireTenant()
export class ClimateController {
  constructor(private readonly svc: ClimateService) {}
  @Get() @Roles('INSURER_ADMIN', 'PRODUCT_MANAGER', 'UNDERWRITER', 'HEAD_OF_UNDERWRITING', 'CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'FINANCE_MAKER', 'FINANCE_CHECKER', 'COMPLIANCE', 'EXECUTIVE')
  overview(@Auth() a: AuthContext) { return this.svc.overview(a.tenantId!); }
  @Get('choices') @Roles('CORPORATE_HR') choices(@Auth() a: AuthContext) { return this.svc.choices(a.tenantId!); }
}
const stopIn = z.object({ reason: z.string().min(10).max(300) });
const SIGNERS = ['CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'EXECUTIVE', 'FINANCE_CHECKER'] as const;

@Controller('v1/tenant/climate')
@RequireTenant()
export class ClimateEventController {
  constructor(private readonly svc: ClimateEventService, private readonly climate: ClimateService) {}
  @Get('stress') @Roles('FINANCE_MAKER', 'FINANCE_CHECKER', 'EXECUTIVE', 'COMPLIANCE') stress(@Auth() a: AuthContext) { return this.climate.stress(a.tenantId!); }
  @Get('events') @Roles('INSURER_ADMIN', 'PRODUCT_MANAGER', 'UNDERWRITER', 'HEAD_OF_UNDERWRITING', 'CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'FINANCE_MAKER', 'FINANCE_CHECKER', 'COMPLIANCE', 'EXECUTIVE')
  list(@Auth() a: AuthContext) { return this.svc.list(a); }
  @Post('events/:id/confirm') @HttpCode(200) @Roles('CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'EXECUTIVE') confirm(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', ParseUUIDPipe) id: string) { return this.svc.confirm(a, c, id); }
  @Post('events/:id/sign') @HttpCode(200) @Roles(...SIGNERS) sign(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', ParseUUIDPipe) id: string) { return this.svc.sign(a, c, id); }
  @Post('stop') @HttpCode(200) @Roles(...SIGNERS) stop(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(stopIn)) b: z.infer<typeof stopIn>) { return this.svc.stop(a, c, b.reason); }
}
@Controller('v1/public/climate')
export class PublicClimateController {
  constructor(private readonly svc: ClimateEventService) {}
  @Public() @Get('events') events() { return this.svc.publicList(); }
}
const areaIn = z.object({ area: z.string().max(40) });
const answerIn = z.object({ damaged: z.boolean() });
const story = z.string().trim().min(10).max(500);
const helpIn = z.object({ coverId: z.string().uuid(), story });
const familyHelpIn = z.object({ policyId: z.string().uuid(), memberNo: z.string().min(1).max(40), story });
const decideIn = z.object({ give: z.boolean(), amountPaisa: z.number().int().min(1).optional(), note: z.string().trim().min(10).max(300) });

@Controller('v1/me')
export class MyClimateController {
  constructor(private readonly svc: ClimateReachService) {}
  @Get('climate') @Roles('CUSTOMER') mine(@Auth() a: AuthContext) { return this.svc.mine(a); }
  @Put('area') @Roles('CUSTOMER') area(@Auth() a: AuthContext, @Body(new ZodPipe(areaIn)) b: z.infer<typeof areaIn>) { return this.svc.setArea(a, b.area); }
  @Post('climate/asks/:id') @HttpCode(200) @Roles('CUSTOMER') answer(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(answerIn)) b: z.infer<typeof answerIn>) { return this.svc.answer(a, c, id, b.damaged); }
  @Post('climate/help') @Roles('CUSTOMER') help(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(helpIn)) b: z.infer<typeof helpIn>) { return this.svc.askMine(a, c, b.coverId, b.story); }
}
@Controller('v1/tenant')
@RequireTenant()
export class ClimateHelpController {
  constructor(private readonly svc: ClimateReachService) {}
  @Post('family-help') @Roles('CORPORATE_HR') forFamily(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(familyHelpIn)) b: z.infer<typeof familyHelpIn>) { return this.svc.askForFamily(a, c, b.policyId, b.memberNo, b.story); }
  @Get('climate/help') @Roles('CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'FINANCE_MAKER', 'FINANCE_CHECKER', 'COMPLIANCE', 'EXECUTIVE') list(@Auth() a: AuthContext) { return this.svc.list(a); }
  @Post('climate/help/:id/decide') @HttpCode(200) @Roles('CLAIMS_MANAGER', 'EXECUTIVE') decide(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(decideIn)) b: z.infer<typeof decideIn>) { return this.svc.decide(a, c, id, b); }
  @Post('climate/help/:id/release') @HttpCode(200) @Roles('FINANCE_CHECKER') release(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', ParseUUIDPipe) id: string) { return this.svc.release(a, c, id); }
}
/** Demo only: makes the invented river rise, a sensor go silent or the ground shake. */
@Controller('v1/demo/hazard')
export class DemoHazardController {
  constructor(private readonly svc: ClimateService) {}
  @Public() @Post() @HttpCode(200) set(@Body(new ZodPipe(pretend)) b: z.infer<typeof pretend>) { if (!env().DEMO_MODE) throw new NotFoundException(); return this.svc.pretend(b); }
}
@Global()
@Module({ imports: [ClaimsModule], controllers: [ClimateController, ClimateEventController, PublicClimateController, MyClimateController, ClimateHelpController, DemoHazardController], providers: [ClimateService, ClimateEventService, ClimateReachService], exports: [ClimateService, ClimateEventService] })
export class ClimateModule {}
