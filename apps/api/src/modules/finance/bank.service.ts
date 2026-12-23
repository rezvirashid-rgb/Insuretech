import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { dayOf } from '@rokkhok/kernel';
import type { BankLine } from '@prisma/client';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { RecordsService } from '../ledger/records.service';
import { cashEntries, type CashEntry } from './cash';
import { parseStatement } from './bank-file';

const DAY = 86400000;
/** Wallets and cards settle a little later. A cash entry younger than this is not yet called missing. */
const SETTLE_DAYS = 3;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const norm = (s: string) => s.trim().toUpperCase();
/** Why a line is still open. DIFFERS: same reference, other amount. DOUBLE: already paid once. TO_RETURN: money we do not keep. */
export type BreakCode = 'NOT_IN_BOOKS' | 'AMOUNT_DIFFERS' | 'DOUBLE' | 'TO_RETURN';

/** Do the bank and the books agree? (ADR-019) A line is matched by reference and exact amount, or by a person. Never by a guess. */
@Injectable()
export class BankService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly clock: ClockService, private readonly records: RecordsService) {}

  async import(a: AuthContext, cid: string, b: { account: string; fileName: string; csv: string }) {
    const parsed = parseStatement(b.csv);
    if ('error' in parsed) throw new BadRequestException(parsed.error);
    const tenantId = a.tenantId!, now = await this.clock.now(tenantId), rows = parsed.rows, sha256 = sha(`${b.account}\n${b.csv}`);
    const late = rows.find((r) => r.bookedAt > now);
    if (late) throw new BadRequestException(`Row ${late.lineNo + 1} is dated in the future`);
    const days = rows.map((r) => r.bookedAt.getTime()), seen = new Map<string, number>();
    const lines = rows.map((r) => {
      const base = [b.account, r.day, norm(r.reference), r.description, r.amountPaisa].join('|'), n = (seen.get(base) ?? 0) + 1;
      seen.set(base, n);
      return { tenantId, lineNo: r.lineNo, bookedAt: r.bookedAt, amountPaisa: BigInt(r.amountPaisa), reference: r.reference, description: r.description, lineKey: sha(`${base}|${n}`) };
    });
    const out = await this.prisma.withTenant(tenantId, async (tx) => {
      if (await tx.bankStatement.count({ where: { sha256 } })) throw new ConflictException('This file was already imported');
      const known = new Set((await tx.bankLine.findMany({ where: { lineKey: { in: lines.map((l) => l.lineKey) } }, select: { lineKey: true } })).map((l) => l.lineKey)), fresh = lines.filter((l) => !known.has(l.lineKey));
      const s = await tx.bankStatement.create({ data: { tenantId, account: b.account, fileName: b.fileName, fromDate: new Date(Math.min(...days)), toDate: new Date(Math.max(...days)), sha256, lineCount: rows.length, importedByUserId: a.userId } });
      await tx.bankLine.createMany({ data: fresh.map((l) => ({ ...l, statementId: s.id })) });
      await this.audit.record(tx, { tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'bank.imported', entityType: 'bank_statement', entityId: s.id, after: { account: b.account, lines: rows.length, new: fresh.length }, correlationId: cid });
      return { id: s.id, lines: rows.length, added: fresh.length, alreadyKnown: rows.length - fresh.length };
    });
    return { ...out, ...(await this.run(tenantId)) };
  }

  /** Matches what is certain and says why the rest is open. Safe to run again. */
  async run(tenantId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId}))`;
      const open = await tx.bankLine.findMany({ where: { status: 'OPEN' }, orderBy: [{ bookedAt: 'asc' }, { lineNo: 'asc' }] });
      if (!open.length) return { matched: 0, open: 0 };
      const cash = await cashEntries(tx), byRef = new Map<string, CashEntry[]>(), used = new Set<string>(), done = new Set<string>();
      for (const c of cash) if (c.reference) byRef.set(norm(c.reference), [...(byRef.get(norm(c.reference)) ?? []), c]);
      const returned = new Set((await tx.payment.findMany({ where: { status: 'REFUNDED', providerRef: { in: open.map((l) => l.reference) } }, select: { providerRef: true } })).map((p) => norm(p.providerRef)));
      const free = (ref: string) => (byRef.get(ref) ?? []).filter((c) => !c.matched && !used.has(c.id));
      const take = async (l: BankLine, es: CashEntry[]) => {
        await tx.bankMatch.createMany({ data: es.map((e) => ({ tenantId, bankLineId: l.id, ledgerEntryId: e.id, amountPaisa: BigInt(e.amountPaisa), method: 'REFERENCE' })) });
        await tx.bankLine.update({ where: { id: l.id }, data: { status: 'MATCHED', breakCode: null } });
        for (const e of es) used.add(e.id); done.add(l.id);
      };
      for (const l of open) {
        const ref = norm(l.reference), amount = Number(l.amountPaisa), exact = ref ? free(ref).filter((c) => c.amountPaisa === amount) : [];
        if (exact.length === 1) { await take(l, exact); continue; }
        // One deposit for several payments, when the bank lists every reference and the sum is exact.
        const refs = [...new Set(`${l.reference} ${l.description}`.split(/[\s,;]+/).map(norm))].filter((r) => byRef.has(r)), many = refs.flatMap(free);
        if (refs.length > 1 && many.length === refs.length && many.reduce((s, e) => s + e.amountPaisa, 0) === amount) await take(l, many);
      }
      const breaks = new Map<BreakCode, string[]>();
      for (const l of open.filter((x) => !done.has(x.id))) {
        if (done.has(l.id)) continue;
        const ref = norm(l.reference), amount = Number(l.amountPaisa), known = byRef.get(ref) ?? [];
        let why: BreakCode = 'NOT_IN_BOOKS';
        if (ref && returned.has(ref) && !free(ref).length) {
          // A payment we gave straight back never enters the books: money in and money out cancel each other.
          const pair = open.find((x) => x.id !== l.id && !done.has(x.id) && norm(x.reference) === ref && Number(x.amountPaisa) === -amount);
          if (pair) { await tx.bankLine.updateMany({ where: { id: { in: [l.id, pair.id] } }, data: { status: 'RETURNED', breakCode: null } }); done.add(l.id); done.add(pair.id); continue; }
          why = 'TO_RETURN';
        } else if (ref && known.some((c) => c.amountPaisa === amount && (c.matched || used.has(c.id)))) why = 'DOUBLE';
        else if (ref && free(ref).length) why = 'AMOUNT_DIFFERS';
        if (l.breakCode !== why) breaks.get(why)?.push(l.id) ?? breaks.set(why, [l.id]);
      }
      for (const [breakCode, ids] of breaks) await tx.bankLine.updateMany({ where: { id: { in: ids } }, data: { breakCode } });
      return { matched: done.size, open: open.length - done.size };
    });
  }

  /** Cash in the books that the bank has not shown although the statement should already include it. */
  private async missingAtBank(tx: Tx): Promise<CashEntry[]> {
    const last = await tx.bankStatement.findFirst({ orderBy: { toDate: 'desc' }, select: { toDate: true } });
    if (!last) return [];
    return (await cashEntries(tx, undefined, true)).filter((e) => e.at.getTime() < last.toDate.getTime() + DAY - SETTLE_DAYS * DAY);
  }

  async overview(tenantId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const statements = await tx.bankStatement.findMany({ orderBy: { createdAt: 'desc' }, take: 20 }), open = await tx.bankLine.findMany({ where: { status: 'OPEN' }, orderBy: { bookedAt: 'desc' }, take: 200, include: { statement: { select: { account: true } } } });
      const counts = await tx.bankLine.groupBy({ by: ['status'], _count: true, _sum: { amountPaisa: true } }), missing = await this.missingAtBank(tx);
      return {
        statements, counts: Object.fromEntries(counts.map((c) => [c.status, c._count])), open: open.map(({ statement, ...l }) => ({ ...l, account: statement.account, amountPaisa: Number(l.amountPaisa) })),
        missingAtBank: missing.slice(0, 200), missingCount: missing.length, missingPaisa: missing.reduce((s, e) => s + e.amountPaisa, 0),
      };
    });
  }
  /** Free cash entries a person can choose from. */
  async free(tenantId: string) { return this.prisma.withTenant(tenantId, async (tx) => (await cashEntries(tx, undefined, true)).slice(-500).reverse()); }

  /** A person says which entries a line pays for. The amounts must add up exactly; a difference needs a journal. */
  async match(a: AuthContext, cid: string, lineId: string, entryIds: string[], reason: string, runId?: string) {
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, (tx) => this.matchIn(tx, { tenantId: a.tenantId!, userId: a.userId, orgId: a.orgId, now, cid }, lineId, entryIds, reason, runId));
  }
  async matchIn(tx: Tx, by: { tenantId: string; userId: string; orgId?: string; now: Date; cid: string }, lineId: string, entryIds: string[], reason: string, runId?: string) {
    const { tenantId } = by;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId}))`;
    const l = await tx.bankLine.findUnique({ where: { id: lineId } });
    if (!l) throw new NotFoundException('Bank line not found');
    if (l.status !== 'OPEN') throw new ConflictException('This bank line is already settled');
    const es = await cashEntries(tx, entryIds);
    if (!es.length) throw new BadRequestException('Choose at least one entry');
    if (es.reduce((s, e) => s + e.amountPaisa, 0) !== Number(l.amountPaisa)) throw new ConflictException('The chosen entries do not add up to this bank line');
    await tx.bankMatch.createMany({ data: es.map((e) => ({ tenantId, bankLineId: l.id, ledgerEntryId: e.id, amountPaisa: BigInt(e.amountPaisa), method: 'PERSON', decidedByUserId: by.userId, runId })) });
    await tx.bankLine.update({ where: { id: l.id }, data: { status: 'MATCHED', breakCode: null } });
    await this.records.decide(tx, { tenantId, kind: 'BANK_MATCH', subjectType: 'bank_line', subjectId: l.id, outcome: 'MATCHED', by: { type: 'PERSON', userId: by.userId, authority: 'FINANCE' }, at: by.now, amountPaisa: Math.abs(Number(l.amountPaisa)), reason, agentRunId: runId });
    await this.audit.record(tx, { tenantId, actorUserId: by.userId, actorOrgId: by.orgId, action: 'bank.matched', entityType: 'bank_line', entityId: l.id, after: { entries: es.map((e) => e.seq) }, reason, correlationId: by.cid });
    return { id: l.id, status: 'MATCHED', entries: es.map((e) => e.seq) };
  }

  /**
   * Demo only: a statement as the bank would send it, made from the books, with the usual trouble planted in it:
   * a fee we never booked, a payment without its reference, and one payment the bank does not show.
   */
  async sample(tenantId: string) {
    const now = await this.clock.now(tenantId);
    return this.prisma.withTenant(tenantId, async (tx) => {
      const es = (await cashEntries(tx, undefined, true)).filter((e) => e.kind !== 'JOURNAL' && e.at <= now).slice(-60), taka = (p: number) => `${p < 0 ? '-' : ''}${Math.floor(Math.abs(p) / 100)}.${String(Math.abs(p) % 100).padStart(2, '0')}`;
      const into = es.filter((e) => e.amountPaisa > 0), unclear = into.at(-1), hidden = into.length > 2 ? into[0] : undefined;
      const rows = es.filter((e) => e !== hidden).map((e) => (e === unclear ? [dayOf(e.at), '', `Mobile wallet deposit, customer wrote: premium for ${e.policyNumber ?? 'my policy'}`, taka(e.amountPaisa)] : [dayOf(e.at), e.reference ?? '', e.amountPaisa > 0 ? 'Wallet deposit' : 'Transfer out', taka(e.amountPaisa)]));
      rows.push([dayOf(now), 'FEE-' + dayOf(now), 'Monthly account charge', '-345.00']);
      return { fileName: `sample-statement-${dayOf(now)}.csv`, csv: ['date,reference,description,amount', ...rows.sort((x, y) => x[0].localeCompare(y[0])).map((r) => r.map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(','))].join('\n') + '\n' };
    });
  }
}
