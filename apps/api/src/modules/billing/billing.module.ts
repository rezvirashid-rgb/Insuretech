import { Module } from '@nestjs/common';
import { BillingAdminController, CustomerBillingController, GroupChangeController } from './billing.controller';
import { BillingService } from './billing.service';
import { EndorsementService } from './endorsement.service';

/** Instalments, grace, lapse, refunds and priced changes (ADR-015). */
@Module({ controllers: [CustomerBillingController, GroupChangeController, BillingAdminController], providers: [BillingService, EndorsementService], exports: [BillingService, EndorsementService] })
export class BillingModule {}
