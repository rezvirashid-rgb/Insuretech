import { Injectable, NotFoundException } from '@nestjs/common';
import { dayOf, endOf, monthOf, monthsOf, quarterOf, shiftMonth } from '@rokkhok/kernel';
import type { Prisma } from '@prisma/client';
import { ClockService } from '../../platform/clock/clock.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { movements } from '../finance/accounts.service';
import { resultOf } from '../finance/figures';
import { FingerprintService } from '../ledger/fingerprint.service';
import { LedgerService } from '../ledger/ledger.service';
import { settingAt } from '../ledger/settings';

const DAY = 86400000;
export type FindingCode = 'SELLER_LICENCE_EXPIRED' | 'SELLER_LICENCE_ENDING' | 'AGENT_LICENCE_ENDING' | 'CLAIM_LATE' | 'COMPLAINT_LATE' | 'MONTH_NOT_CLOSED' | 'RETURN_NOT_FILED' | 'REINSURER_NOT_SETTLED' | 'SEAL_BROKEN' | 'BOOKS_DISAGREE' | 'EXPENSES_OVER_LIMIT';
export interface Found { code: FindingCode; subjectKey: string; severity: 'HIGH' | 'MEDIUM'; detail: Record<string, string | number> }
/** Our own working deadlines, invented for the demo. The legal ones must be confirmed (licensing questions). */
export const DEADLINES = { closeDays: 15, returnDays: 45, settleDays: 60, licenceDays: 30 };

/** Fixed rules, checked every night (ADR-022). The compliance agent may explain a finding; it never decides whether there is one. */
@Injectable()
export class ChecksService {
  constructor(private readonly prisma: PrismaService, private readonly clock: ClockService, private readonly ledger: LedgerService, private readonly seals: FingerprintService) {}

  async run(tenantId: string) {
    const now = await this.clock.now(tenantId), seals = await this.seals.verify(tenantId);
    return this.prisma.withTenant(tenantId, async (tx) => {
      const found = await this.look(tx, tenantId, now);
      if (!seals.ok) found.push({ code: 'SEAL_BROKEN', subjectKey: String(seals.brokenSeal), severity: 'HIGH', detail: { seal: seals.brokenSeal ?? 0 } });
      const keep = new Set<string>();
      for (const f of found) {
        const detail = f.detail as Prisma.InputJsonValue, where = { tenantId_code_subjectKey: { tenantId, code: f.code, subjectKey: f.subjectKey } };
        const old = await tx.complianceFinding.findUnique({ where });
        const r = await tx.complianceFinding.upsert({ where, create: { tenantId, ...f, detail, firstSeenAt: now, lastSeenAt: now }, update: { severity: f.severity, detail, lastSeenAt: now, resolvedAt: null, ...(old?.resolvedAt ? { firstSeenAt: now, explanation: null, runId: null } : {}) } });
        keep.add(r.id);
      }
      const gone = await tx.complianceFinding.updateMany({ where: { resolvedAt: null, id: { notIn: [...keep] } }, data: { resolvedAt: now } });
      return { open: found.length, high: found.filter((f) => f.severity === 'HIGH').length, resolved: gone.count };
    });
  }

  private async look(tx: Tx, tenantId: string, now: Date): Promise<Found[]> {
    const out: Found[] = [], soon = new Date(now.getTime() + DEADLINES.licenceDays * DAY);
    for (const i of await tx.intermediary.findMany({ where: { status: 'ACTIVE', licenceExpiry: { lte: soon } } })) out.push({ code: i.licenceExpiry! <= now ? 'SELLER_LICENCE_EXPIRED' : 'SELLER_LICENCE_ENDING', subjectKey: i.id, severity: i.licenceExpiry! <= now ? 'HIGH' : 'MEDIUM', detail: { name: i.licenceNo, on: dayOf(i.licenceExpiry!) } });
    for (const g of await tx.agent.findMany({ where: { status: 'ACTIVE', licenceExpiresAt: { lte: soon } } })) out.push({ code: 'AGENT_LICENCE_ENDING', subjectKey: g.code, severity: g.licenceExpiresAt! <= now ? 'HIGH' : 'MEDIUM', detail: { name: g.name, on: dayOf(g.licenceExpiresAt!) } });
    for (const c of await tx.claim.findMany({ where: { status: { in: ['INTIMATED', 'UNDER_REVIEW', 'APPROVAL_PENDING'] }, slaDueAt: { lt: now } }, take: 200 })) out.push({ code: 'CLAIM_LATE', subjectKey: c.id, severity: 'HIGH', detail: { claim: c.claimNo, due: dayOf(c.slaDueAt) } });
    for (const c of await tx.complaint.findMany({ where: { status: { notIn: ['RESOLVED', 'CLOSED'] }, slaDueAt: { lt: now } }, take: 200 })) out.push({ code: 'COMPLAINT_LATE', subjectKey: c.id, severity: 'HIGH', detail: { category: c.category, due: dayOf(c.slaDueAt) } });

    const first = await tx.ledgerEntry.findFirst({ orderBy: { entryDate: 'asc' }, select: { entryDate: true } });
    if (first) {
      const closed = await this.ledger.closedTo(tx, tenantId), late = new Date(now.getTime() - DEADLINES.closeDays * DAY);
      const open: string[] = []; for (let m = closed ? shiftMonth(closed, 1) : monthOf(first.entryDate); endOf(m) <= late; m = shiftMonth(m, 1)) open.push(m);
      if (open.length) out.push({ code: 'MONTH_NOT_CLOSED', subjectKey: open[0], severity: open.length > 1 ? 'HIGH' : 'MEDIUM', detail: { month: open[0], count: open.length } });
      if (closed) for (let m = monthOf(first.entryDate); m <= closed; m = shiftMonth(m, 1)) {
        const q = quarterOf(m); if (monthsOf(q)[2] !== m) continue;
        const age = (now.getTime() - endOf(m).getTime()) / DAY;
        if (age > DEADLINES.returnDays && !(await tx.regulatorReturn.count({ where: { quarter: q, status: 'FILED' } }))) out.push({ code: 'RETURN_NOT_FILED', subjectKey: q, severity: 'HIGH', detail: { quarter: q } });
        if (age > DEADLINES.settleDays) for (const r of await tx.riCession.findMany({ where: { entryDate: { gte: new Date(endOf(shiftMonth(m, -3)).getTime()), lt: endOf(m) } }, distinct: ['reinsurer'], select: { reinsurer: true } }))
          if (!(await tx.reinsurerStatement.count({ where: { quarter: q, reinsurer: r.reinsurer, status: 'SETTLED' } }))) out.push({ code: 'REINSURER_NOT_SETTLED', subjectKey: `${q}|${r.reinsurer}`, severity: 'MEDIUM', detail: { quarter: q, reinsurer: r.reinsurer } });
      }
      const limit = (await settingAt(tx, tenantId, 'EXPENSE_LIMIT', now))?.value.bps;
      if (limit) {
        const year = dayOf(now).slice(0, 4), mov = new Map<string, number>(); for (const m of await movements(tx, endOf(`${Number(year) - 1}-12`), now)) if (m.line !== 'LIFE') mov.set(m.code, (mov.get(m.code) ?? 0) + m.amount);
        const used = resultOf(mov).costToWritten; if (used !== null && used > limit) out.push({ code: 'EXPENSES_OVER_LIMIT', subjectKey: year, severity: 'HIGH', detail: { usedBps: used, limitBps: limit } });
      }
    }
    for (const c of await this.ledger.checksIn(tx)) if (!c.ok) out.push({ code: 'BOOKS_DISAGREE', subjectKey: c.name, severity: 'HIGH', detail: { check: c.name, books: c.booksPaisa, operations: c.operationsPaisa } });
    return out;
  }

  async list(tenantId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => ({ deadlines: DEADLINES, open: await tx.complianceFinding.findMany({ where: { resolvedAt: null }, orderBy: [{ severity: 'asc' }, { firstSeenAt: 'asc' }] }), resolved: await tx.complianceFinding.findMany({ where: { resolvedAt: { not: null } }, orderBy: { resolvedAt: 'desc' }, take: 20 }) }));
  }
  async one(tx: Tx, id: string) { const f = await tx.complianceFinding.findUnique({ where: { id } }); if (!f) throw new NotFoundException('Finding not found'); return f; }
}
