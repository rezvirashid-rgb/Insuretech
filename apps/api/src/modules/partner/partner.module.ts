import { Module } from '@nestjs/common';
import { ClaimsModule } from '../claims/claims.module';
import { ProductsModule } from '../products/products.module';
import { PurchaseModule } from '../purchase/purchase.module';
import { ApiKeyGuard, PartnerAdminController, PartnerController } from './partner.controller';
import { PartnerService } from './partner.service';

@Module({ imports: [ProductsModule, PurchaseModule, ClaimsModule], controllers: [PartnerController, PartnerAdminController], providers: [PartnerService, ApiKeyGuard], exports: [PartnerService] })
export class PartnerModule {}
