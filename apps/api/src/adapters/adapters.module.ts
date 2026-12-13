import { Global, Module } from '@nestjs/common';
import { MockSmsAdapter } from './sms/mock-sms.adapter';
import { SmsPort } from './sms/sms.port';

@Global()
@Module({ providers: [{ provide: SmsPort, useClass: MockSmsAdapter }], exports: [SmsPort] })
export class AdaptersModule {}
