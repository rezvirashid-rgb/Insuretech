import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { endOf, monthsOf, quarterOf, shiftMonth, startOf } from '@rokkhok/kernel';
import type { Prisma, RegulatorReturn } from '@prisma/client';
import { AuditService, canonical } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { movements } from '../finance/accounts.service';
import { FingerprintService } from '../ledger/fingerprint.service';
import { LedgerService } from '../ledger/ledger.service';
import { RecordsService } from '../ledger/records.service';
import { settingAt, type ReturnLayout } from '../ledger/settings';

export interface ReturnLine { code: string; label: string; labelBn: string; paisa: number; accounts: string[]; measure: 'MOVEMENT' | 'BALANCE'; side: 'CREDIT' | 'DEBIT'; businessLine: string | null; from: string | null; before: string }
export const returnHash = (insurer: string, quarter: string, versionNo: number, lines: ReturnLine[]) => createHash('sha256').update(canonical(['rokkhok-return-1', insurer, quarter, versionNo, lines])).digest('hex');

/**
 * The quarterly return (ADR-022). Built only from closed months; every line keeps the accounts and dates behind it, so
 * anyone can add it up again from the ledger. Compliance signs, an executive files. A filed return never changes.
 */
@Injectable()
export class ReturnsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly clock: ClockService, private readonly ledger: LedgerService, private readonly records: RecordsService, private readonly seals: FingerprintService) {}

  private async compute(tx: Tx, layout: ReturnLayout, quarter: string): Promise<ReturnLine[]> {
    const m = monthsOf(quarter), from = startOf(m[0]), to = endOf(m[2]);
    const mov = await movements(tx, from, to), bal = await movements(tx, null, to, true);
    return layout.lines.map((l) => {
      const v = (l.measure === 'MOVEMENT' ? mov : bal).filter((x) => l.accounts.includes(x.code) && (!l.businessLine || x.line === l.businessLine)).reduce((s, x) => s + x.amount, 0);
      return { code: l.code, label: l.label, labelBn: l.labelBn, paisa: (l.side === 'CREDIT' ? v : -v) || 0, accounts: l.accounts, measure: l.measure, side: l.side, businessLine: l.businessLine ?? null, from: l.measure === 'MOVEMENT' ? from.toISOString() : null, before: to.toISOString() };
    });
  }

  /** Quarters that can be prepared, and everything prepared so far. */
  async list(tenantId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const closed = await this.ledger.closedTo(tx, tenantId), first = await tx.accountingPeriod.findFirst({ where: { status: 'CLOSED' }, orderBy: { month: 'asc' }, select: { month: true } }), ready: string[] = [];
      if (closed && first) for (let m = first.month; m <= closed; m = shiftMonth(m, 1)) { const q = quarterOf(m); if (!ready.includes(q) && monthsOf(q)[2] <= closed) ready.push(q); }
      return { closedTo: closed, ready: ready.reverse(), returns: await this.named(tx, await tx.regulatorReturn.findMany({ orderBy: [{ quarter: 'desc' }, { versionNo: 'desc' }] })) };
    });
  }
  private async named(tx: Tx, rows: RegulatorReturn[]) {
    const names = new Map((await tx.user.findMany({ where: { id: { in: rows.flatMap((r) => [r.preparedByUserId, r.signedByUserId, r.filedByUserId].filter((x): x is string => !!x)) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
    return rows.map((r) => ({ ...r, preparedBy: names.get(r.preparedByUserId), signedBy: r.signedByUserId ? names.get(r.signedByUserId) : null, filedBy: r.filedByUserId ? names.get(r.filedByUserId) : null }));
  }

  async prepare(a: AuthContext, cid: string, quarter: string) {
    const tenantId = a.tenantId!, now = await this.clock.now(tenantId);
    return this.prisma.withTenant(tenantId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId}))`;
      const closed = await this.ledger.closedTo(tx, tenantId), last = monthsOf(quarter)[2];
      if (!closed || last > closed) throw new ConflictException('A return needs all three months of the quarter closed');
      const layout = await settingAt(tx, tenantId, 'RETURN_LAYOUT', new Date(endOf(last).getTime() - 1));
      if (!layout) throw new ConflictException('No return layout has been approved');
      const t = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId } }), prev = await tx.regulatorReturn.findFirst({ where: { quarter }, orderBy: { versionNo: 'desc' } });
      const lines = await this.compute(tx, layout.value, quarter), versionNo = (prev?.versionNo ?? 0) + 1;
      const r = await tx.regulatorReturn.create({ data: { tenantId, quarter, versionNo, status: 'DRAFT', layoutId: layout.id, lines: lines as unknown as Prisma.InputJsonValue, hash: returnHash(t.code, quarter, versionNo, lines), preparedByUserId: a.userId, preparedAt: now } });
      await this.audit.record(tx, { tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'return.prepared', entityType: 'regulator_return', entityId: r.id, after: { quarter, versionNo, hash: r.hash }, correlationId: cid });
      return r;
    });
  }

  async step(a: AuthContext, cid: string, id: string, step: 'sign' | 'file', note: string) {
    const tenantId = a.tenantId!, now = await this.clock.now(tenantId);
    return this.prisma.withTenant(tenantId, async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId}))`;
      const r = await this.get(tx, id), want = step === 'sign' ? 'DRAFT' : 'SIGNED';
      if (r.status !== want) throw new ConflictException(`This return is ${r.status}`);
      if (await tx.regulatorReturn.count({ where: { quarter: r.quarter, versionNo: { gt: r.versionNo } } })) throw new ConflictException('A newer version of this return exists');
      if (step === 'file' && r.signedByUserId === a.userId) throw new ForbiddenException('The person who signed the return cannot also file it');
      if (!(await this.matches(tx, r))) throw new ConflictException('The figures no longer match the ledger; prepare a new version');
      const kind = step === 'sign' ? 'RETURN_SIGNED' : 'RETURN_FILED';
      await this.records.decide(tx, { tenantId, kind, subjectType: 'regulator_return', subjectId: id, outcome: step === 'sign' ? 'SIGNED' : 'FILED', by: { type: 'PERSON', userId: a.userId, authority: step === 'sign' ? 'COMPLIANCE' : 'EXECUTIVE' }, at: now, reason: note });
      let data: Prisma.RegulatorReturnUpdateInput = { status: 'SIGNED', signedByUserId: a.userId, signedAt: now };
      if (step === 'file') { const s = await this.seals.sealIn(tx, tenantId, now); data = { status: 'FILED', filedByUserId: a.userId, filedAt: now, sealNo: s.sealed ? s.sealNo : (await this.seals.last(tx))!.sealNo }; }
      const u = await tx.regulatorReturn.update({ where: { id }, data });
      await this.audit.record(tx, { tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: `return.${step === 'sign' ? 'signed' : 'filed'}`, entityType: 'regulator_return', entityId: id, after: { hash: r.hash }, reason: note, correlationId: cid });
      return u;
    });
  }

  private async get(tx: Tx, id: string) { const r = await tx.regulatorReturn.findUnique({ where: { id } }); if (!r) throw new NotFoundException('Return not found'); return r; }
  /** Adds the lines up again from the ledger and checks the hash. */
  private async matches(tx: Tx, r: RegulatorReturn) {
    const lines = r.lines as unknown as ReturnLine[], layout = { name: 'check', lines: lines.map(({ code, label, labelBn, accounts, measure, side, businessLine }) => ({ code, label, labelBn, accounts, measure, side, ...(businessLine ? { businessLine } : {}) })) } as ReturnLayout;
    const t = await tx.tenant.findUniqueOrThrow({ where: { id: r.tenantId } }), again = await this.compute(tx, layout, r.quarter);
    return again.every((l, i) => l.paisa === lines[i].paisa) && returnHash(t.code, r.quarter, r.versionNo, lines) === r.hash;
  }
  async verify(tenantId: string, id: string) { return this.prisma.withTenant(tenantId, async (tx) => { const r = await this.get(tx, id); return { id, hash: r.hash, matchesLedger: await this.matches(tx, r) }; }); }

  /** The ledger entries behind one figure. */
  async trace(tenantId: string, id: string, code: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const l = ((await this.get(tx, id)).lines as unknown as ReturnLine[]).find((x) => x.code === code);
      if (!l) throw new NotFoundException('Line not found');
      const rows = await tx.ledgerLine.findMany({ where: { accountCode: { in: l.accounts }, ...(l.businessLine ? { businessLine: l.businessLine } : {}), entry: { entryDate: { ...(l.from ? { gte: new Date(l.from) } : {}), lt: new Date(l.before) }, ...(l.measure === 'MOVEMENT' ? { kind: { not: 'YEAR_END' } } : {}) } }, include: { entry: true }, orderBy: { entry: { seq: 'asc' } } });
      const v = (x: (typeof rows)[number]) => (l.side === 'CREDIT' ? 1 : -1) * Number(x.creditPaisa - x.debitPaisa);
      return { line: l, count: rows.length, sumPaisa: rows.reduce((s, x) => s + v(x), 0), entries: rows.slice(0, 200).map((x) => ({ seq: x.entry.seq, date: x.entry.entryDate, kind: x.entry.kind, description: x.entry.description, account: x.accountCode, paisa: v(x) })) };
    });
  }

  async notes(a: AuthContext, cid: string, id: string, notes: string) { return this.prisma.withTenant(a.tenantId!, (tx) => this.notesIn(tx, a, cid, id, notes)); }
  async notesIn(tx: Tx, a: AuthContext, cid: string, id: string, notes: string, runId?: string) {
    const r = await this.get(tx, id);
    if (r.status !== 'DRAFT') throw new ConflictException(`This return is ${r.status}`);
    await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'return.notes_changed', entityType: 'regulator_return', entityId: id, after: { byAgent: !!runId }, correlationId: cid });
    return tx.regulatorReturn.update({ where: { id }, data: { notes, notesRunId: runId ?? null } });
  }

  /** For the regulator: filed returns only, each checked against the ledger again at this moment. */
  async forRegulator() {
    const all = await this.prisma.withSystem('regulator reads filed returns', async (tx) => ({ rows: await tx.regulatorReturn.findMany({ where: { status: 'FILED' }, orderBy: [{ quarter: 'desc' }, { versionNo: 'desc' }] }), tenants: await tx.tenant.findMany({ select: { id: true, code: true, name: true } }) }));
    const out = [];
    for (const r of all.rows) { const t = all.tenants.find((x) => x.id === r.tenantId)!; out.push({ id: r.id, insurer: t.name, code: t.code, quarter: r.quarter, versionNo: r.versionNo, lines: r.lines, notes: r.notes, hash: r.hash, sealNo: r.sealNo, filedAt: r.filedAt, matchesLedger: (await this.verify(r.tenantId, r.id)).matchesLedger }); }
    return out;
  }
}
