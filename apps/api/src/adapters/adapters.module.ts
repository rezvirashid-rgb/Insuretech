import { Global, Module } from '@nestjs/common';
import { MockSmsAdapter } from './sms/mock-sms.adapter';
import { SmsPort } from './sms/sms.port';
import { MockWalletAdapter } from './wallet/mock-wallet.adapter';
import { WalletPort } from './wallet/wallet.port';

@Global()
@Module({ providers: [{ provide: SmsPort, useClass: MockSmsAdapter }, { provide: WalletPort, useClass: MockWalletAdapter }], exports: [SmsPort, WalletPort] })
export class AdaptersModule {}
