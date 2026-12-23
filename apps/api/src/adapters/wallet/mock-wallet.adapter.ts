import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { WalletPort, type AskResult, type SendResult, type TransferIn } from './wallet.port';

/** Our pretend balance with each company: Tk 5 crore. */
const FLOAT = 50_000_000_00;
/**
 * No real money moves. The last three digits of a number choose how the company behaves, so every problem can be shown:
 * 901 other name · 902 no wallet · 903 wallet blocked · 904 no answer, but the money did arrive · 905 no answer and it never arrived.
 */
const behaviour = (account: string) => account.slice(-3);

@Injectable()
export class MockWalletAdapter extends WalletPort {
  constructor(private readonly prisma: PrismaService) { super(); }
  async checkName(_provider: string, account: string): Promise<'MATCH' | 'DIFFERENT' | 'NO_WALLET'> {
    return behaviour(account) === '901' ? 'DIFFERENT' : behaviour(account) === '902' ? 'NO_WALLET' : 'MATCH';
  }
  async send(t: TransferIn): Promise<SendResult> {
    const b = t.provider === 'BANK' ? '' : behaviour(t.account);
    if (b === '905') return { status: 'UNCLEAR' };
    const status = b === '902' || b === '903' ? 'FAILED' : 'PAID';
    const row = await this.prisma.withSystem('mock wallet', (tx) => tx.mockTransfer.upsert({
      where: { reference: t.reference }, create: { reference: t.reference, provider: t.provider, account: t.account, amountPaisa: BigInt(t.amountPaisa), status }, update: { sentCount: { increment: 1 } },
    }));
    if (b === '904') return { status: 'UNCLEAR' };
    return row.status === 'PAID' ? { status: 'PAID' } : { status: 'FAILED', reason: b === '902' ? 'NO_WALLET' : 'WALLET_BLOCKED' };
  }
  async ask(reference: string): Promise<AskResult> {
    const row = await this.prisma.withSystem('mock wallet', (tx) => tx.mockTransfer.findUnique({ where: { reference } }));
    return !row ? { status: 'NOT_FOUND' } : row.status === 'PAID' ? { status: 'PAID' } : { status: 'FAILED', reason: 'WALLET_BLOCKED' };
  }
  async balance(provider: string) {
    const s = await this.prisma.withSystem('mock wallet', (tx) => tx.mockTransfer.aggregate({ where: { provider, status: 'PAID' }, _sum: { amountPaisa: true } }));
    return FLOAT - Number(s._sum.amountPaisa ?? 0);
  }
}
