import { Module } from '@nestjs/common';
import { CatalogController } from './catalog.controller';
import { CatalogService } from './catalog.service';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';

@Module({ controllers: [ProductsController, CatalogController], providers: [ProductsService, CatalogService], exports: [CatalogService] })
export class ProductsModule {}
