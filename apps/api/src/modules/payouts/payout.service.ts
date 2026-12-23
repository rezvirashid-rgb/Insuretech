import { ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { dayOf } from '@rokkhok/kernel';
import type { Payout } from '@prisma/client';
import { SmsPort } from '../../adapters/sms/sms.port';
import { WalletPort, type AskResult } from '../../adapters/wallet/wallet.port';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { settingAt } from '../ledger/settings';

const DAY = 86400000, MINUTE = 60000;
/** A wallet confirmed this recently waits for a person, unless it is the number the customer signs in with. */
const NEW_WALLET_DAYS = 3;
/** Minutes until we ask again about an unclear payment. After the last one a person has to look. */
const ASK_AGAIN = [1, 5, 30, 120, 720];
/** These end by themselves; the others need a person or the customer. */
const PASSING = ['DAY_LIMIT', 'WALLET_DAY_LIMIT', 'LOW_BALANCE'];
const PREFIX: Record<string, string> = { disbursement: 'PAYOUT', obligation: 'REFUND' };
const taka = (p: number) => `Tk ${(p / 100).toLocaleString('en-US')}`;
export interface Sms { to: string; kind: string; body: string }
export interface Paid { tenantId: string; sourceId: string; amountPaisa: number; reference: string; decisionId: string; at: Date; cid: string }
type OnPaid = (tx: Tx, p: Paid) => Promise<Sms | null | undefined>;
export interface PayoutIn { tenantId: string; source: { type: string; id: string }; amountPaisa: number; title: string; decisionId: string; at: Date; payeeName: string; partyId?: string | null; to?: { provider: string; account: string } }

/**
 * Money on its way to people (ADR-023). Whoever owes money creates a payout inside their own transaction, after two
 * people agreed. This service sends it, and tells the owner only once the wallet company has confirmed it: the books
 * show cash leaving when it left. An answer we did not get is never answered by sending again.
 */
@Injectable()
export class PayoutService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Payouts');
  private readonly owners = new Map<string, OnPaid>();
  private timer?: NodeJS.Timeout;
  private busy = false;
  constructor(private readonly prisma: PrismaService, private readonly clock: ClockService, private readonly audit: AuditService, private readonly wallets: WalletPort, private readonly sms: SmsPort) {}

  onModuleInit() {
    if (process.env.OUTBOX_POLL === 'off') return;
    this.timer = setInterval(() => void this.sweep().catch((e) => this.log.error(e)), 10_000);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  /** What to do in the owner's books once the money has arrived. */
  whenPaid(sourceType: string, f: OnPaid) { this.owners.set(sourceType, f); }

  async create(tx: Tx, p: PayoutIn) {
    const limits = (await settingAt(tx, p.tenantId, 'WALLET_LIMITS', p.at))?.value;
    // Organisations, and amounts a wallet cannot take, go by bank transfer.
    const rail = (p.partyId || p.to) && (!limits || p.amountPaisa <= limits.perPaymentPaisa) ? 'WALLET' : 'BANK';
    return tx.payout.create({ data: { tenantId: p.tenantId, sourceType: p.source.type, sourceId: p.source.id, amountPaisa: BigInt(p.amountPaisa), rail, partyId: p.partyId ?? null, payeeName: p.payeeName, provider: p.to?.provider, account: p.to?.account, title: p.title, decisionId: p.decisionId, createdAt: p.at } });
  }

  /** Where it goes now. The customer's confirmed wallet, or else the number they sign in with. */
  private async destination(tx: Tx, p: Payout, now: Date) {
    if (p.rail === 'BANK') return { provider: 'BANK', account: 'BANK', fresh: false, checked: 'MATCH' as string | null };
    if (p.provider && p.account) return { provider: p.provider, account: p.account, fresh: false, checked: null };
    const party = await tx.party.findUniqueOrThrow({ where: { id: p.partyId! } }), w = await tx.wallet.findFirst({ where: { partyId: party.id, status: 'ACTIVE' } });
    if (!w) return party.mobile ? { provider: 'BKASH', account: party.mobile, fresh: false, checked: null } : null;
    return { provider: w.provider, account: w.mobile, fresh: w.mobile !== party.mobile && now.getTime() - w.confirmedAt!.getTime() < NEW_WALLET_DAYS * DAY, checked: w.nameCheck };
  }

  /** Sends one payout if nothing speaks against it. Safe to call twice: only a READY payout is ever sent. */
  async send(tenantId: string, id: string, cid: string = randomUUID()): Promise<string> {
    const now = await this.clock.now(tenantId), inTenant = <T>(f: (tx: Tx) => Promise<T>) => this.prisma.withTenant(tenantId, f);
    const seen = await inTenant(async (tx) => { const p = await tx.payout.findUnique({ where: { id } }); return p && { p, to: p.status === 'READY' ? await this.destination(tx, p, now) : null }; });
    if (!seen) throw new NotFoundException('Payout not found');
    if (seen.p.status !== 'READY') return seen.p.status;
    let name: string | null = null, balance = 0;
    try { if (seen.to) { name = seen.to.checked ?? (await this.wallets.checkName(seen.to.provider, seen.to.account, seen.p.payeeName)); balance = await this.wallets.balance(seen.to.provider); } }
    catch { await inTenant((tx) => tx.payout.updateMany({ where: { id, status: 'READY' }, data: { nextTryAt: new Date(Date.now() + MINUTE) } })); return 'READY'; }

    const order = await inTenant(async (tx) => {
      // One at a time per insurer, so that two payments cannot both use the last of a daily limit.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`payout:${tenantId}`}))`;
      const [row] = await tx.$queryRaw<{ status: string }[]>`SELECT status FROM payout WHERE id = ${id}::uuid FOR UPDATE`;
      if (row.status !== 'READY') return null;
      const p = await tx.payout.findUniqueOrThrow({ where: { id } }), to = await this.destination(tx, p, now), amount = Number(p.amountPaisa);
      if (to && (to.account !== seen.to?.account || to.provider !== seen.to?.provider)) return null; // changed this very moment: the next round looks again
      const hold = await this.holdFor(tx, p, to, name, balance, now);
      if (hold || !to) {
        await tx.payout.update({ where: { id }, data: { hold: hold ?? 'NO_WALLET', nextTryAt: new Date(Date.now() + 5 * MINUTE) } });
        return { hold: hold ?? 'NO_WALLET', first: p.hold !== hold, p };
      }
      const no = p.attempts + 1, reference = `${PREFIX[p.sourceType] ?? 'PAY'}-${randomBytes(6).toString('hex')}`;
      const t = await tx.payoutTry.create({ data: { tenantId, payoutId: id, no, reference, provider: to.provider, account: to.account, amountPaisa: p.amountPaisa, sentAt: now } });
      await tx.payout.update({ where: { id }, data: { status: 'SENT', hold: null, reason: null, attempts: no, nextTryAt: new Date(Date.now() + ASK_AGAIN[0] * MINUTE) } });
      return { tryId: t.id, transfer: { reference, provider: to.provider, account: to.account, amountPaisa: amount } };
    });
    if (!order) return 'READY';
    if ('hold' in order) { if (order.hold === 'NO_WALLET' && order.first) await this.askForWallet(order.p!); return 'READY'; }
    // The order is stored before it is sent. If this process dies now, the next one asks; it does not send.
    const result = await this.wallets.send(order.transfer!).catch(() => ({ status: 'UNCLEAR' as const }));
    return this.settle(tenantId, id, order.tryId!, result, cid);
  }

  private async holdFor(tx: Tx, p: Payout, to: Awaited<ReturnType<PayoutService['destination']>>, name: string | null, balance: number, now: Date): Promise<string | null> {
    if (!to) return 'NO_WALLET';
    if (to.provider === 'BANK') return null;
    if (name === 'NO_WALLET') return 'NO_WALLET';
    if (p.allowedAccount !== `${to.provider}:${to.account}`) { if (name === 'DIFFERENT') return 'NAME_DIFFERS'; if (to.fresh) return 'WALLET_CHANGED'; }
    const amount = Number(p.amountPaisa), limits = (await settingAt(tx, p.tenantId, 'WALLET_LIMITS', now))?.value;
    if (!limits) return 'NO_LIMITS';
    const from = new Date(`${dayOf(now)}T00:00:00+06:00`), today = { tenantId: p.tenantId, status: { not: 'FAILED' }, provider: { not: 'BANK' }, sentAt: { gte: from, lt: new Date(from.getTime() + DAY) } };
    const sum = async (where: object) => Number((await tx.payoutTry.aggregate({ where: { ...today, ...where }, _sum: { amountPaisa: true } }))._sum.amountPaisa ?? 0);
    if ((await sum({ account: to.account })) + amount > limits.perWalletDayPaisa) return 'WALLET_DAY_LIMIT';
    if ((await sum({})) + amount > limits.perDayPaisa) return 'DAY_LIMIT';
    return balance < amount ? 'LOW_BALANCE' : null;
  }

  /** Writes down what the wallet company said. Paid money is booked here, once, in the same transaction. */
  private async settle(tenantId: string, id: string, tryId: string, r: AskResult, cid: string): Promise<string> {
    const at = await this.clock.now(tenantId);
    const out = await this.prisma.withTenant(tenantId, async (tx) => {
      await tx.$queryRaw`SELECT id FROM payout WHERE id = ${id}::uuid FOR UPDATE`;
      const p = await tx.payout.findUniqueOrThrow({ where: { id } }), t = await tx.payoutTry.findUniqueOrThrow({ where: { id: tryId } });
      if (t.status === 'PAID' || t.status === 'FAILED') return { status: p.status };
      if (r.status === 'PAID') {
        await tx.payoutTry.update({ where: { id: tryId }, data: { status: 'PAID', settledAt: at } });
        await tx.payout.update({ where: { id }, data: { status: 'PAID', paidAt: at, hold: null, reason: null } });
        const owner = this.owners.get(p.sourceType);
        if (!owner) throw new Error(`Nobody books a payout for ${p.sourceType}`);
        return { status: 'PAID', sms: await owner(tx, { tenantId, sourceId: p.sourceId, amountPaisa: Number(p.amountPaisa), reference: t.reference, decisionId: p.decisionId, at, cid }) };
      }
      if (r.status === 'UNCLEAR') {
        const wait = ASK_AGAIN[Math.min(t.asked, ASK_AGAIN.length - 1)];
        await tx.payoutTry.update({ where: { id: tryId }, data: { status: 'UNCLEAR', asked: { increment: 1 } } });
        await tx.payout.update({ where: { id }, data: { status: 'UNCLEAR', reason: 'NO_ANSWER', nextTryAt: new Date(Date.now() + wait * MINUTE) } });
        return { status: 'UNCLEAR' };
      }
      const reason = r.status === 'NOT_FOUND' ? 'NOT_FOUND' : r.reason;
      await tx.payoutTry.update({ where: { id: tryId }, data: { status: 'FAILED', reason, settledAt: at } });
      await tx.payout.update({ where: { id }, data: { status: 'FAILED', reason } });
      await this.audit.record(tx, { tenantId, action: 'payout.failed', entityType: 'payout', entityId: id, reason, after: { reference: t.reference, provider: t.provider }, correlationId: cid });
      return { status: 'FAILED', ask: ['NO_WALLET', 'WALLET_BLOCKED'].includes(reason) ? p : null };
    });
    if (out.sms) await this.sms.send(out.sms);
    if (out.ask) await this.askForWallet(out.ask);
    return out.status;
  }

  /** Asks the wallet company what became of the open attempt. Never sends. */
  async ask(tenantId: string, id: string, cid: string = randomUUID()): Promise<string> {
    const t = await this.prisma.withTenant(tenantId, (tx) => tx.payoutTry.findFirst({ where: { payoutId: id, status: { in: ['SENT', 'UNCLEAR'] } } }));
    if (!t) throw new ConflictException('Nothing is open with the wallet company for this payout');
    return this.settle(tenantId, id, t.id, await this.wallets.ask(t.reference).catch(() => ({ status: 'UNCLEAR' as const })), cid);
  }

  /** Every few seconds: sends what is ready, asks about what is open. A restart of the server loses nothing. */
  async sweep(limit = 100) {
    if (this.busy) return { sent: 0, asked: 0 };
    this.busy = true;
    try {
      const due = await this.prisma.withSystem('payouts due', (tx) => tx.payout.findMany({ where: { nextTryAt: { lte: new Date() }, OR: [{ status: { in: ['SENT', 'UNCLEAR'] } }, { status: 'READY', OR: [{ hold: null }, { hold: { in: PASSING } }] }] }, orderBy: { nextTryAt: 'asc' }, take: limit, select: { id: true, tenantId: true, status: true } }));
      let sent = 0, asked = 0;
      for (const p of due) try { if (p.status === 'READY') { await this.send(p.tenantId, p.id); sent++; } else { await this.ask(p.tenantId, p.id); asked++; } } catch (e) { this.log.error(`${p.id}: ${(e as Error).message}`); }
      return { sent, asked };
    } finally { this.busy = false; }
  }

  // ---- what people see and do ----
  async list(tenantId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const include = { tries: { orderBy: { no: 'asc' as const } } }, stuck = { OR: [{ status: { in: ['FAILED', 'UNCLEAR', 'SENT'] } }, { status: 'READY' }] };
      const [open, paid, sums] = [await tx.payout.findMany({ where: stuck, include, orderBy: { createdAt: 'asc' }, take: 200 }), await tx.payout.findMany({ where: { status: 'PAID' }, include, orderBy: { paidAt: 'desc' }, take: 50 }), await tx.payout.groupBy({ by: ['status'], _count: true, _sum: { amountPaisa: true } })];
      const now = await this.clock.now(tenantId), limits = (await settingAt(tx, tenantId, 'WALLET_LIMITS', now))?.value ?? null;
      const view = (p: (typeof open)[number]) => ({ id: p.id, title: p.title, payeeName: p.payeeName, amountPaisa: Number(p.amountPaisa), rail: p.rail, status: p.status, hold: p.hold, reason: p.reason, createdAt: p.createdAt, paidAt: p.paidAt, tries: p.tries.map((t) => ({ no: t.no, reference: t.reference, provider: t.provider, account: t.provider === 'BANK' ? null : `•••${t.account.slice(-4)}`, status: t.status, reason: t.reason, sentAt: t.sentAt })) });
      return { open: open.map(view), paid: paid.map(view), totals: sums.map((s) => ({ status: s.status, count: s._count, amountPaisa: Number(s._sum.amountPaisa ?? 0) })), limits };
    });
  }
  private async act(a: AuthContext, cid: string, id: string, action: string, reason: string | undefined, change: (tx: Tx, p: Payout) => Promise<object>) {
    await this.prisma.withTenant(a.tenantId!, async (tx) => {
      await tx.$queryRaw`SELECT id FROM payout WHERE id = ${id}::uuid FOR UPDATE`;
      const p = await tx.payout.findUnique({ where: { id } });
      if (!p) throw new NotFoundException('Payout not found');
      await tx.payout.update({ where: { id }, data: await change(tx, p) });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action, entityType: 'payout', entityId: id, reason, correlationId: cid });
    });
    return { id, status: await this.send(a.tenantId!, id, cid) };
  }
  /** A new attempt, to wherever the customer now wants it. Refused while an earlier one is open: that one must be asked about. */
  retry(a: AuthContext, cid: string, id: string) {
    return this.act(a, cid, id, 'payout.retried', undefined, async (_tx, p) => {
      if (p.status !== 'FAILED' && p.status !== 'READY') throw new ConflictException(p.status === 'PAID' ? 'This is already paid' : 'We do not know yet whether the first attempt arrived. Ask the wallet company first');
      return { status: 'READY', hold: null, reason: null };
    });
  }
  /** A person accepts this one wallet, although it is new or carries another name. A later change of wallet needs a new look. */
  allow(a: AuthContext, cid: string, id: string, reason: string) {
    return this.act(a, cid, id, 'payout.wallet_allowed', reason, async (tx, p) => {
      if (p.status !== 'READY' || !['WALLET_CHANGED', 'NAME_DIFFERS'].includes(p.hold ?? '')) throw new ConflictException('Nothing about this wallet needs a decision');
      const to = await this.destination(tx, p, await this.clock.now(a.tenantId));
      return { hold: null, allowedByUserId: a.userId, allowedAccount: `${to!.provider}:${to!.account}` };
    });
  }
  async askCustomer(a: AuthContext, id: string) {
    const p = await this.prisma.withTenant(a.tenantId!, (tx) => tx.payout.findUnique({ where: { id } }));
    if (!p) throw new NotFoundException('Payout not found');
    if (p.status !== 'FAILED' && p.status !== 'READY') throw new ConflictException(`Payout is ${p.status}`);
    return { asked: await this.askForWallet(p) };
  }
  private async askForWallet(p: Payout) {
    const to = p.account ?? (p.partyId ? (await this.prisma.withTenant(p.tenantId, (tx) => tx.party.findUnique({ where: { id: p.partyId! } })))?.mobile : null);
    if (!to) return false;
    await this.sms.send({ to, kind: 'WALLET_NEEDED', body: `Rokkhok: we have ${taka(Number(p.amountPaisa))} for you, but your wallet did not accept it. Please sign in and choose another wallet. We never ask for your PIN. (synthetic demo)` });
    return true;
  }
}
