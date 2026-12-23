import { Controller, Get, HttpCode, Module, Post } from '@nestjs/common';
import { Auth, RequireTenant, Roles, type AuthContext } from '../../platform/http/auth-context';
import { AgentsModule } from '../agents/agents.module';
import { BillingModule } from '../billing/billing.module';
import { ComplianceModule } from '../compliance/compliance.module';
import { FinanceModule } from '../finance/finance.module';
import { ReinsuranceModule } from '../reinsurance/reinsurance.module';
import { NightService } from './night.service';

@Controller('v1/tenant/night')
@RequireTenant()
export class NightController {
  constructor(private readonly night: NightService) {}
  @Get() @Roles('FINANCE_MAKER', 'FINANCE_CHECKER', 'EXECUTIVE', 'COMPLIANCE', 'INSURER_ADMIN') list(@Auth() a: AuthContext) { return this.night.list(a.tenantId!); }
  @Post('run') @HttpCode(200) @Roles('FINANCE_MAKER', 'FINANCE_CHECKER', 'EXECUTIVE', 'INSURER_ADMIN') run(@Auth() a: AuthContext) { return this.night.run(a.tenantId!, { userId: a.userId, orgId: a.orgId }); }
}

@Module({ imports: [BillingModule, FinanceModule, ReinsuranceModule, ComplianceModule, AgentsModule], controllers: [NightController], providers: [NightService], exports: [NightService] })
export class NightModule {}
