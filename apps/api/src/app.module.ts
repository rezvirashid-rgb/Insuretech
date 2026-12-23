import { ClimateModule } from './modules/climate/climate.module';
import { Module } from '@nestjs/common';
import { APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { AdaptersModule } from './adapters/adapters.module';
import { AuthModule } from './modules/auth/auth.module';
import { DemoModule } from './modules/demo/demo.module';
import { HealthController } from './modules/health/health.controller';
import { ProductsModule } from './modules/products/products.module';
import { PurchaseModule } from './modules/purchase/purchase.module';
import { ClaimsModule } from './modules/claims/claims.module';
import { IntegrationModule } from './modules/integration/integration.module';
import { PartnerModule } from './modules/partner/partner.module';
import { AgentsModule } from './modules/agents/agents.module';
import { PayoutsModule } from './modules/payouts/payouts.module';
import { LedgerModule } from './modules/ledger/ledger.module';
import { DistributionModule } from './modules/distribution/distribution.module';
import { ComplianceModule } from './modules/compliance/compliance.module';
import { FinanceModule } from './modules/finance/finance.module';
import { NightModule } from './modules/night/night.module';
import { ReinsuranceModule } from './modules/reinsurance/reinsurance.module';
import { TwinModule } from './modules/twin/twin.module';
import { TenantModule } from './modules/tenant/tenant.module';
import { AuditInterceptor } from './platform/audit/audit.interceptor';
import { AuditModule } from './platform/audit/audit.module';
import { ClockModule } from './platform/clock/clock.module';
import { AuthGuard } from './platform/http/auth.guard';
import { HttpPlatformModule } from './platform/http/http.module';
import { IdempotencyInterceptor } from './platform/idempotency/idempotency.interceptor';
import { OutboxModule } from './platform/outbox/outbox.module';
import { PrismaModule } from './platform/prisma/prisma.module';

import { RewardsModule } from './modules/rewards/rewards.module';
@Module({
  imports: [PrismaModule, HttpPlatformModule, AuditModule, OutboxModule, ClockModule, AdaptersModule, LedgerModule, AuthModule, PayoutsModule, ClimateModule, RewardsModule, TenantModule, ProductsModule, PurchaseModule, ClaimsModule, AgentsModule, DistributionModule, IntegrationModule, PartnerModule, ReinsuranceModule, FinanceModule, ComplianceModule, NightModule, TwinModule, DemoModule],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    // Order: idempotency wraps audit, so a replayed request is not audited twice.
    { provide: APP_INTERCEPTOR, useClass: IdempotencyInterceptor },
    { provide: APP_INTERCEPTOR, useClass: AuditInterceptor },
  ],
})
export class AppModule {}
