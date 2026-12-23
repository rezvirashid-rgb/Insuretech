import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { credit, debit, entry } from '@rokkhok/kernel';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { ACCOUNTS as A } from '../ledger/chart';
import { LedgerService } from '../ledger/ledger.service';
import { RecordsService } from '../ledger/records.service';
import { cashEntries } from './cash';
import { COSTS } from './figures';

export interface JournalLine { account: string; debitPaisa: number; creditPaisa: number }
/** Costs, bank items and capital. Premium, claims, reserves and reinsurance only ever move through their own process. */
export const JOURNAL_ACCOUNTS: string[] = [A.CASH, A.ACCRUED_COSTS, A.BANK_UNMATCHED, A.CAPITAL, ...COSTS];
const FUND = 'SHAREHOLDER';

/** Manual entries: one person writes, another approves (ADR-019). */
@Injectable()
export class JournalService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly clock: ClockService, private readonly ledger: LedgerService, private readonly records: RecordsService) {}

  async list(tenantId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const rows = await tx.journalRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
      const names = new Map((await tx.user.findMany({ where: { id: { in: rows.flatMap((r) => [r.makerUserId, r.checkerUserId ?? r.makerUserId]) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      return { accounts: (await tx.ledgerAccount.findMany({ where: { code: { in: JOURNAL_ACCOUNTS } }, orderBy: { code: 'asc' } })).map((x) => ({ code: x.code, name: x.name, nameBn: x.nameBn })), journals: rows.map((r) => ({ ...r, maker: names.get(r.makerUserId), checker: r.checkerUserId ? names.get(r.checkerUserId) : null })) };
    });
  }

  async propose(a: AuthContext, cid: string, b: { forDate: Date; reason: string; lines: JournalLine[]; bankLineId?: string; entryIds?: string[] }) {
    const now = await this.clock.now(a.tenantId);
    if (b.forDate > now) throw new BadRequestException('A journal cannot be dated in the future');
    const wrong = b.lines.find((l) => !JOURNAL_ACCOUNTS.includes(l.account));
    if (wrong) throw new BadRequestException(`Account ${wrong.account} cannot be changed by hand`);
    try { this.toLines(b.lines); } catch (e) { throw new BadRequestException((e as Error).message); }
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      if (b.bankLineId) {
        const l = await tx.bankLine.findUnique({ where: { id: b.bankLineId } });
        if (!l) throw new NotFoundException('Bank line not found');
        if (l.status !== 'OPEN') throw new ConflictException('This bank line is already settled');
        const cash = b.lines.filter((x) => x.account === A.CASH).reduce((s, x) => s + x.debitPaisa - x.creditPaisa, 0);
        const also = (await cashEntries(tx, b.entryIds ?? [])).reduce((s, e) => s + e.amountPaisa, 0);
        if (cash !== Number(l.amountPaisa) - also) throw new BadRequestException('The cash line must explain the bank line exactly');
        if (await tx.journalRequest.count({ where: { bankLineId: l.id, status: 'PROPOSED' } })) throw new ConflictException('A journal for this bank line is already waiting');
      }
      const j = await tx.journalRequest.create({ data: { tenantId: a.tenantId!, forDate: b.forDate, reason: b.reason, lines: b.lines as unknown as Prisma.InputJsonValue, status: 'PROPOSED', bankLineId: b.bankLineId, matchEntryIds: b.bankLineId ? b.entryIds ?? [] : [], makerUserId: a.userId } });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'journal.proposed', entityType: 'journal_request', entityId: j.id, after: { lines: b.lines }, reason: b.reason, correlationId: cid });
      return j;
    });
  }

  async decide(a: AuthContext, cid: string, id: string, accept: boolean, note: string) {
    const tenantId = a.tenantId!, now = await this.clock.now(tenantId);
    return this.prisma.withTenant(tenantId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId}))`;
      const j = await tx.journalRequest.findUnique({ where: { id } });
      if (!j) throw new NotFoundException('Journal not found');
      if (j.status !== 'PROPOSED') throw new ConflictException(`This journal is ${j.status}`);
      if (j.makerUserId === a.userId) throw new ForbiddenException('Nobody may approve their own journal');
      const lines = j.lines as unknown as JournalLine[];
      const d = await this.records.decide(tx, { tenantId, kind: 'JOURNAL', subjectType: 'journal_request', subjectId: id, outcome: accept ? 'POSTED' : 'REFUSED', by: { type: 'PERSON', userId: a.userId, authority: 'FINANCE_CHECKER' }, at: now, amountPaisa: lines.reduce((s, l) => s + l.debitPaisa, 0), reason: note });
      if (accept) {
        const e = await this.ledger.post(tx, { tenantId, kind: 'JOURNAL', at: j.forDate, description: `Journal: ${j.reason}`.slice(0, 200), source: { type: 'journal_request', id }, businessLine: 'COMPANY', decisionId: d.id, correlationId: cid, lines: this.toLines(lines) });
        if (j.bankLineId) {
          const l = await tx.bankLine.findUniqueOrThrow({ where: { id: j.bankLineId } });
          if (l.status !== 'OPEN') throw new ConflictException('This bank line was settled in the meantime');
          const also = await cashEntries(tx, j.matchEntryIds), own = Number(l.amountPaisa) - also.reduce((s, x) => s + x.amountPaisa, 0);
          await tx.bankMatch.createMany({ data: [...also, { id: e.id, amountPaisa: own }].map((x) => ({ tenantId, bankLineId: l.id, ledgerEntryId: x.id, amountPaisa: BigInt(x.amountPaisa), method: 'PERSON', decidedByUserId: a.userId })) });
          await tx.bankLine.update({ where: { id: l.id }, data: { status: 'EXPLAINED', breakCode: null } });
        }
      }
      const u = await tx.journalRequest.update({ where: { id }, data: { status: accept ? 'POSTED' : 'REFUSED', checkerUserId: a.userId, decidedAt: now, decisionId: d.id } });
      await this.audit.record(tx, { tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: accept ? 'journal.posted' : 'journal.refused', entityType: 'journal_request', entityId: id, reason: note, correlationId: cid });
      return u;
    });
  }

  private toLines(lines: JournalLine[]) { return entry(...lines.map((l) => (l.debitPaisa > 0 && l.creditPaisa > 0 ? (() => { throw new Error('A line has either a debit or a credit'); })() : l.debitPaisa ? debit(l.account, l.debitPaisa, FUND) : credit(l.account, l.creditPaisa, FUND)))); }
}
