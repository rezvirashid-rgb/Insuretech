import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { SmsMessageInput, SmsPort } from './sms.port';

/** Writes messages to sms_message so the demo "phone panel" can display them. No real SMS is sent. */
@Injectable()
export class MockSmsAdapter extends SmsPort {
  constructor(private readonly prisma: PrismaService) { super(); }
  async send(msg: SmsMessageInput): Promise<void> {
    await this.prisma.withSystem('mock sms', (tx) =>
      tx.smsMessage.create({ data: { toMobile: msg.to, body: msg.body, kind: msg.kind ?? 'GENERIC' } }));
  }
}
