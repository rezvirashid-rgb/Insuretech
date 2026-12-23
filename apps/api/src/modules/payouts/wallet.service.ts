import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { normalizeBdMobile } from '@rokkhok/shared';
import { SmsPort } from '../../adapters/sms/sms.port';
import { WalletPort } from '../../adapters/wallet/wallet.port';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { AuthService } from '../auth/auth.service';

const hide = (m: string) => `${m.slice(0, 6)}•••••${m.slice(-3)}`;

/** Where a customer wants to be paid. Only the customer can set it, and only with a code sent to that very number (ADR-023). */
@Injectable()
export class WalletService {
  constructor(private readonly prisma: PrismaService, private readonly auth: AuthService, private readonly wallets: WalletPort, private readonly clock: ClockService, private readonly audit: AuditService, private readonly sms: SmsPort) {}

  private async party(tx: Tx, a: AuthContext) {
    const p = await tx.party.findUnique({ where: { userId: a.userId } });
    if (!p) throw new NotFoundException('No customer record for this account');
    return p;
  }
  async mine(a: AuthContext) {
    return this.prisma.withSystem('my wallet', async (tx) => {
      const p = await this.party(tx, a), w = await tx.wallet.findFirst({ where: { partyId: p.id, status: 'ACTIVE' } });
      const waiting = await tx.payout.findMany({ where: { partyId: p.id, status: { not: 'PAID' } }, orderBy: { createdAt: 'desc' }, take: 10 });
      return {
        wallet: w ? { provider: w.provider, mobile: w.mobile, confirmedAt: w.confirmedAt, nameCheck: w.nameCheck } : null, signInMobile: p.mobile,
        waiting: waiting.map((x) => ({ id: x.id, title: x.title, amountPaisa: Number(x.amountPaisa), status: x.status, needsWallet: x.hold === 'NO_WALLET' || x.status === 'FAILED', rail: x.rail })),
      };
    });
  }
  async request(a: AuthContext, provider: string, raw: string, cid?: string) {
    const mobile = normalizeBdMobile(raw);
    if (!mobile) throw new BadRequestException('Invalid Bangladeshi mobile number');
    if ((await this.wallets.checkName(provider, mobile, '')) === 'NO_WALLET') throw new BadRequestException('This number has no wallet with that company');
    const w = await this.prisma.withSystem('wallet request', async (tx) => {
      const p = await this.party(tx, a);
      await tx.wallet.deleteMany({ where: { partyId: p.id, status: 'PENDING' } });
      return tx.wallet.create({ data: { partyId: p.id, provider, mobile } });
    });
    await this.auth.requestOtp(mobile, cid);
    return { id: w.id, sentTo: hide(mobile) };
  }
  async confirm(a: AuthContext, cid: string, id: string, code: string) {
    const w = await this.prisma.withSystem('wallet', async (tx) => { const p = await this.party(tx, a), row = await tx.wallet.findFirst({ where: { id, partyId: p.id, status: 'PENDING' } }); if (!row) throw new NotFoundException('Start again: this wallet is not waiting for a code'); return { ...row, name: p.fullName, old: p.mobile }; });
    if (!(await this.auth.checkCode(w.mobile, code))) throw new BadRequestException('Invalid or expired code');
    const nameCheck = await this.wallets.checkName(w.provider, w.mobile, w.name), now = await this.clock.now();
    if (nameCheck === 'NO_WALLET') throw new BadRequestException('This number has no wallet with that company');
    await this.prisma.withSystem('wallet confirm', async (tx) => {
      await tx.wallet.updateMany({ where: { partyId: w.partyId, status: 'ACTIVE' }, data: { status: 'REPLACED' } });
      const u = await tx.wallet.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'ACTIVE', nameCheck, confirmedAt: now } });
      if (!u.count) throw new ConflictException('This wallet was already confirmed');
      // Money that only waited for a wallet moves on by itself.
      await tx.payout.updateMany({ where: { partyId: w.partyId, status: 'READY', hold: 'NO_WALLET' }, data: { hold: null, nextTryAt: new Date() } });
      await this.audit.record(tx, { tenantId: null, actorUserId: a.userId, action: 'wallet.changed', entityType: 'wallet', entityId: id, after: { provider: w.provider, ending: w.mobile.slice(-3), nameCheck }, correlationId: cid });
    });
    // The old number hears about it too: someone else may be changing it.
    if (w.old) await this.sms.send({ to: w.old, kind: 'WALLET_CHANGED', body: `Rokkhok: money for you will now go to ${w.provider} ${hide(w.mobile)}. If this was not you, call us now. (synthetic demo)` });
    return this.mine(a);
  }
}
