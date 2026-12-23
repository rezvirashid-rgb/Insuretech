import { Body, Controller, Get, Global, HttpCode, Module, NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import { env } from '../../platform/env';
import { Auth, AuthContext, Public, RequireTenant, Roles } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { ClimateService } from './climate.service';
import { ClimateEventService } from './event.service';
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
  constructor(private readonly svc: ClimateEventService) {}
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
/** Demo only: makes the invented river rise, a sensor go silent or the ground shake. */
@Controller('v1/demo/hazard')
export class DemoHazardController {
  constructor(private readonly svc: ClimateService) {}
  @Public() @Post() @HttpCode(200) set(@Body(new ZodPipe(pretend)) b: z.infer<typeof pretend>) { if (!env().DEMO_MODE) throw new NotFoundException(); return this.svc.pretend(b); }
}
@Global()
@Module({ imports: [ClaimsModule], controllers: [ClimateController, ClimateEventController, PublicClimateController, DemoHazardController], providers: [ClimateService, ClimateEventService], exports: [ClimateService, ClimateEventService] })
export class ClimateModule {}
