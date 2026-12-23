import { Body, Controller, Get, Global, HttpCode, Module, NotFoundException, Post } from '@nestjs/common';
import { z } from 'zod';
import { env } from '../../platform/env';
import { Auth, AuthContext, Public, RequireTenant, Roles } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { ClimateService } from './climate.service';

const pretend = z.object({ station: z.string().max(60), metric: z.enum(['LEVEL', 'FLOODED', 'SHAKING']), kind: z.enum(['MEASURED', 'FORECAST']).optional(), source: z.string().max(60).optional(), value: z.number().int().min(0).max(5000).nullable(), doubtful: z.boolean().optional() });

@Controller('v1/tenant/climate')
@RequireTenant()
export class ClimateController {
  constructor(private readonly svc: ClimateService) {}
  @Get() @Roles('INSURER_ADMIN', 'PRODUCT_MANAGER', 'UNDERWRITER', 'HEAD_OF_UNDERWRITING', 'CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'FINANCE_MAKER', 'FINANCE_CHECKER', 'COMPLIANCE', 'EXECUTIVE')
  overview(@Auth() a: AuthContext) { return this.svc.overview(a.tenantId!); }
  @Get('choices') @Roles('CORPORATE_HR') choices(@Auth() a: AuthContext) { return this.svc.choices(a.tenantId!); }
}
/** Demo only: makes the invented river rise, a sensor go silent or the ground shake. */
@Controller('v1/demo/hazard')
export class DemoHazardController {
  constructor(private readonly svc: ClimateService) {}
  @Public() @Post() @HttpCode(200) set(@Body(new ZodPipe(pretend)) b: z.infer<typeof pretend>) { if (!env().DEMO_MODE) throw new NotFoundException(); return this.svc.pretend(b); }
}
@Global()
@Module({ controllers: [ClimateController, DemoHazardController], providers: [ClimateService], exports: [ClimateService] })
export class ClimateModule {}
