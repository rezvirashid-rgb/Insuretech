import { Global, Module } from '@nestjs/common';
import { HazardPort } from './hazard/hazard.port';
import { MockHazardAdapter } from './hazard/mock-hazard.adapter';
import { MockSmsAdapter } from './sms/mock-sms.adapter';
import { SmsPort } from './sms/sms.port';
import { MockWalletAdapter } from './wallet/mock-wallet.adapter';
import { WalletPort } from './wallet/wallet.port';

@Global()
@Module({ providers: [{ provide: SmsPort, useClass: MockSmsAdapter }, { provide: WalletPort, useClass: MockWalletAdapter }, { provide: HazardPort, useClass: MockHazardAdapter }], exports: [SmsPort, WalletPort, HazardPort] })
export class AdaptersModule {}
