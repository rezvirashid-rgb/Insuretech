import { Module } from '@nestjs/common';
import { BillingModule } from '../billing/billing.module';
import { ProductsModule } from '../products/products.module';
import { CustomerController, PaymentsController, PolicyAdminController } from './purchase.controller';
import { PurchaseService } from './purchase.service';

@Module({ imports: [ProductsModule, BillingModule], controllers: [CustomerController, PaymentsController, PolicyAdminController], providers: [PurchaseService], exports: [PurchaseService] })
export class PurchaseModule {}
