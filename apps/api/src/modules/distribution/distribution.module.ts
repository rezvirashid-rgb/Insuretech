import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { ClaimsModule } from '../claims/claims.module';
import { PurchaseModule } from '../purchase/purchase.module';
import { DashboardService } from './dashboard.service';
import { CustomerRenewalsController, DistributionAdminController, IntermediaryController, RegulatorController } from './distribution.controller';
import { DistributionService } from './distribution.service';
import { RenewalsService } from './renewals.service';

@Module({
  imports: [BillingModule, PurchaseModule, ClaimsModule],
  controllers: [IntermediaryController, DistributionAdminController, CustomerRenewalsController, RegulatorController],
  providers: [DistributionService, RenewalsService, DashboardService],
})
export class DistributionModule {}
