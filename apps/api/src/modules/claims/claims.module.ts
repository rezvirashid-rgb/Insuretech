import { Module } from '@nestjs/common';
import { ClaimsAdminController, CustomerClaimsController, HospitalController } from './claims.controller';
import { ClaimsOpsController, CustomerClaimsExtController, PartnerController } from './claims-ext.controller';
import { ClaimsService } from './claims.service';
import { ComplaintsService } from './complaints.service';
import { FraudService } from './fraud.service';
import { MotorLifeService } from './motor-life.service';

@Module({
  controllers: [HospitalController, CustomerClaimsController, CustomerClaimsExtController, PartnerController, ClaimsAdminController, ClaimsOpsController],
  providers: [ClaimsService, FraudService, MotorLifeService, ComplaintsService], exports: [ClaimsService, FraudService, MotorLifeService],
})
export class ClaimsModule {}
