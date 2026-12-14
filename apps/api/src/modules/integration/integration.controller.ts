import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import { Auth, AuthContext, RequireTenant, Roles } from '../../platform/http/auth-context';
import { LegacySyncService } from './legacy-sync.service';

/** Operator view of the system-of-engagement sync for tenants whose core is the insurer's own system. */
@Controller('v1/tenant/legacy')
@RequireTenant()
export class LegacyController {
  constructor(private readonly svc: LegacySyncService) {}
  @Get('sync') @Roles('INSURER_ADMIN', 'EXECUTIVE', 'COMPLIANCE', 'CLAIMS_MANAGER') status(@Auth() a: AuthContext) { return this.svc.status(a.tenantId!); }
  @Post('retry') @HttpCode(200) @Roles('INSURER_ADMIN') retry(@Auth() a: AuthContext) { return this.svc.retry(a.tenantId!); }
  @Post('drain') @HttpCode(200) @Roles('INSURER_ADMIN') drain(@Auth() a: AuthContext) { return this.svc.drain(a.tenantId!); }
  @Post('reconcile') @HttpCode(200) @Roles('INSURER_ADMIN', 'COMPLIANCE') reconcile(@Auth() a: AuthContext) { return this.svc.reconcile(a.tenantId!); }
}
