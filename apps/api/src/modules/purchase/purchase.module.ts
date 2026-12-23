import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { ProductsModule } from '../products/products.module';
import { AssistantService } from './assistant.service';
import { AssistantController, CustomerController, PaymentsController, PolicyAdminController } from './purchase.controller';
import { PurchaseService } from './purchase.service';

@Module({ imports: [ProductsModule, BillingModule], controllers: [CustomerController, PaymentsController, AssistantController, PolicyAdminController], providers: [PurchaseService, AssistantService], exports: [PurchaseService] })
export class PurchaseModule {}
