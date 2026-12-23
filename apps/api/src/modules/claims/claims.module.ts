import { Module } from '@nestjs/common';
import { ClaimsAdminController, CustomerClaimsController, HospitalController } from './claims.controller';
import { ClaimsOpsController, CustomerClaimsExtController, PartnerController } from './claims-ext.controller';
import { AuthorityController } from './authority.controller';
import { AuthorityService } from './authority.service';
import { ReserveService } from './reserve.service';
import { CaptureController, ClaimPhotoController } from './capture.controller';
import { CaptureService } from './capture.service';
import { ClaimsService } from './claims.service';
import { ComplaintsService } from './complaints.service';
import { FraudService } from './fraud.service';
import { MotorLifeService } from './motor-life.service';

@Module({
  controllers: [HospitalController, CustomerClaimsController, CustomerClaimsExtController, PartnerController, ClaimsAdminController, ClaimsOpsController, AuthorityController, CaptureController, ClaimPhotoController],
  providers: [ClaimsService, AuthorityService, ReserveService, FraudService, MotorLifeService, ComplaintsService, CaptureService], exports: [ClaimsService, AuthorityService, ReserveService, FraudService, MotorLifeService],
})
export class ClaimsModule {}
