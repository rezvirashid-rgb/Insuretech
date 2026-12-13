import { Module } from '@nestjs/common';
import { ClaimsAdminController, CustomerClaimsController, HospitalController } from './claims.controller';
import { ClaimsService } from './claims.service';

@Module({ controllers: [HospitalController, CustomerClaimsController, ClaimsAdminController], providers: [ClaimsService], exports: [ClaimsService] })
export class ClaimsModule {}
