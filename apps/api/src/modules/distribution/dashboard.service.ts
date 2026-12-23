import { Injectable } from '@nestjs/common';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { ClaimsService } from '../claims/claims.service';
import { RenewalsService } from './renewals.service';

const num = (v: bigint | number | null | undefined) => Number(v ?? 0);
const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((s, x) => s + f(x), 0);
const csvCell = (v: unknown) => { const s = v === null || v === undefined ? '' : v instanceof Date ? v.toISOString() : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const COLUMNS: Record<string, string[]> = {
  policies: ['policy_number', 'regulator_id', 'line', 'status', 'channel', 'premium_bdt', 'starts_at', 'ends_at', 'renewal'],
  claims: ['claim_no', 'kind', 'status', 'claimed_bdt', 'approved_bdt', 'intimated_at', 'closed_at', 'age_days', 'outstanding'],
  complaints: ['complaint_id', 'category', 'status', 'level', 'raised_at', 'sla_due_at', 'closed_at'],
};
export const toCsv = (rows: Record<string, unknown>[], cols: string[]) => {
  return [cols.join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(','))].join('\n') + '\n';
};
// Data-minimisation: the export holds no names, NIDs or mobile numbers, only the references an inspector needs.
export type Section = 'policies' | 'claims' | 'complaints';

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService, private readonly clock: ClockService, private readonly audit: AuditService, private readonly claims: ClaimsService, private readonly renewals: RenewalsService) {}

  /** "What needs my attention?" plus the headline numbers for the insurer's executive. */
  async ceo(tenantId: string) {
    const now = await this.clock.now(tenantId);
    const claims = await this.claims.metrics(tenantId);
    const renewals = await this.renewals.due(tenantId, 30);
    const rest = await this.prisma.withTenant(tenantId, async (tx) => {
      const pols = await tx.policy.findMany({ select: { status: true, line: true, channel: true, premiumPaisa: true } });
      const inForce = pols.filter((p) => p.status === 'IN_FORCE');
      const gwpBy = (key: 'line' | 'channel') => { const m: Record<string, number> = {}; for (const p of inForce) m[p[key]] = (m[p[key]] ?? 0) + num(p.premiumPaisa); return m; };
      const quotes = await tx.quote.count();
      const complaints = await tx.complaint.findMany({ select: { status: true, level: true, slaDueAt: true } });
      const signals = await tx.fraudSignal.findMany({ where: { status: 'OPEN' }, select: { severity: true } });
      const accr = await tx.commissionAccrual.findMany({ select: { amountPaisa: true } });
      const uw = pols.filter((p) => p.status === 'UW_REFERRED').length;
      const paid = await tx.claim.findMany({ where: { status: 'PAID' }, select: { approvedPaisa: true } });
      const open = complaints.filter((c) => !['RESOLVED', 'CLOSED'].includes(c.status));
      return {
        policiesInForce: inForce.length, grossWrittenPremiumPaisa: sum(inForce, (p) => num(p.premiumPaisa)), gwpByLine: gwpBy('line'), gwpByChannel: gwpBy('channel'),
        funnel: { quotes, proposals: pols.length, issued: pols.filter((p) => ['IN_FORCE', 'CANCELLED', 'EXPIRED', 'LAPSED'].includes(p.status)).length },
        claimsPaidPaisa: sum(paid, (c) => num(c.approvedPaisa)),
        complaints: { open: open.length, overdue: open.filter((c) => c.slaDueAt < now).length, escalated: open.filter((c) => c.level > 1).length },
        fraudOpen: { HIGH: signals.filter((s) => s.severity === 'HIGH').length, MEDIUM: signals.filter((s) => s.severity === 'MEDIUM').length, LOW: signals.filter((s) => s.severity === 'LOW').length },
        commissionPayablePaisa: sum(accr, (x) => num(x.amountPaisa)), uwReferred: uw,
      };
    });
    const gwp = rest.grossWrittenPremiumPaisa;
    const lossRatio = gwp ? rest.claimsPaidPaisa / gwp : null; // illustrative: paid claims over written premium
    const attention: { severity: 'HIGH' | 'MEDIUM' | 'INFO'; text: string; link: string }[] = [];
    const awaiting = claims.byStatus.APPROVAL_PENDING ?? 0;
    if (claims.slaBreaches > 0) attention.push({ severity: 'HIGH', text: `${claims.slaBreaches} claim(s) have breached the 72-hour SLA`, link: '/portal/claims' });
    if (rest.complaints.overdue > 0) attention.push({ severity: 'HIGH', text: `${rest.complaints.overdue} complaint(s) are past their SLA`, link: '/portal/complaints' });
    if (rest.fraudOpen.HIGH > 0) attention.push({ severity: 'HIGH', text: `${rest.fraudOpen.HIGH} HIGH fraud signal(s) are open`, link: '/portal/complaints' });
    if (awaiting > 0) attention.push({ severity: 'MEDIUM', text: `${awaiting} claim(s) are waiting for approval`, link: '/portal/claims' });
    if (rest.uwReferred > 0) attention.push({ severity: 'MEDIUM', text: `${rest.uwReferred} proposal(s) are referred to underwriting`, link: '/portal' });
    const highRisk = renewals.filter((r) => r.risk.band === 'HIGH').length;
    if (renewals.length) attention.push({ severity: highRisk ? 'MEDIUM' : 'INFO', text: `${renewals.length} policy renewal(s) due within 30 days${highRisk ? `, ${highRisk} at high lapse risk` : ''}`, link: '/portal/renewals' });
    return { asOf: now.toISOString(), ...rest, lossRatio, claims, renewals: { due30: renewals.length, highRisk }, attention, note: 'Loss ratio is illustrative (paid claims over in-force written premium).' };
  }

  /** Regulatory export (template format). Section data is audited and carries no personal identifiers. */
  async export(a: AuthContext, cid: string, section: Section) {
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      let rows: Record<string, unknown>[] = [];
      if (section === 'policies') {
        const p = await tx.policy.findMany({ where: { number: { not: null } }, orderBy: { createdAt: 'asc' } });
        rows = p.map((x) => ({ policy_number: x.number, regulator_id: x.regulatorId, line: x.line, status: x.status, channel: x.channel, premium_bdt: num(x.premiumPaisa) / 100, starts_at: x.startsAt, ends_at: x.endsAt, renewal: x.renewalOfId ? 'Y' : 'N' }));
      } else if (section === 'claims') {
        const c = await tx.claim.findMany({ orderBy: { createdAt: 'asc' } });
        const age = (d: { createdAt: Date; closedAt: Date | null }) => Math.floor(((d.closedAt ?? now).getTime() - d.createdAt.getTime()) / 86400000);
        rows = c.map((x) => ({ claim_no: x.claimNo, kind: x.kind, status: x.status, claimed_bdt: num(x.claimedPaisa) / 100, approved_bdt: num(x.approvedPaisa) / 100, intimated_at: x.createdAt, closed_at: x.closedAt, age_days: age(x), outstanding: ['PAID', 'REJECTED', 'WITHDRAWN'].includes(x.status) ? 'N' : 'Y' }));
      } else {
        const c = await tx.complaint.findMany({ orderBy: { createdAt: 'asc' } });
        rows = c.map((x) => ({ complaint_id: x.id, category: x.category, status: x.status, level: x.level, raised_at: x.createdAt, sla_due_at: x.slaDueAt, closed_at: x.closedAt }));
      }
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'regulatory.export', entityType: 'export', entityId: section, after: { rows: rows.length }, correlationId: cid });
      return { section, generatedAt: now.toISOString(), rows };
    });
  }

  /** Read-only market statistics for the regulator: aggregates per insurer, never individual records. */
  async regulatorStats() {
    return this.prisma.withSystem('regulator aggregate', async (tx) => {
      const tenants = await tx.tenant.findMany({ select: { id: true, code: true, name: true } });
      const pols = await tx.policy.findMany({ select: { tenantId: true, status: true, line: true, premiumPaisa: true } });
      const claims = await tx.claim.findMany({ select: { tenantId: true, status: true, createdAt: true, closedAt: true } });
      const complaints = await tx.complaint.findMany({ select: { tenantId: true, status: true } });
      const insurers = tenants.map((t) => {
        const p = pols.filter((x) => x.tenantId === t.id && x.status === 'IN_FORCE');
        const c = claims.filter((x) => x.tenantId === t.id);
        const settled = c.filter((x) => ['APPROVED', 'PAYMENT_INSTRUCTED', 'PAID'].includes(x.status)).length, decided = settled + c.filter((x) => x.status === 'REJECTED').length;
        const paid = c.filter((x) => x.status === 'PAID' && x.closedAt);
        const k = complaints.filter((x) => x.tenantId === t.id);
        return {
          insurer: t.name, code: t.code, policiesInForce: p.length, grossWrittenPremiumPaisa: sum(p, (x) => num(x.premiumPaisa)), lines: [...new Set(p.map((x) => x.line))],
          claimsIntimated: c.length, claimsOutstanding: c.filter((x) => !['PAID', 'REJECTED', 'WITHDRAWN'].includes(x.status)).length, settlementRatio: decided ? settled / decided : null,
          avgSettlementHours: paid.length ? sum(paid, (x) => x.closedAt!.getTime() - x.createdAt.getTime()) / paid.length / 3600000 : null,
          complaints: k.length, complaintsResolved: k.filter((x) => ['RESOLVED', 'CLOSED'].includes(x.status)).length,
        };
      });
      return { generatedAt: new Date().toISOString(), insurers, note: 'Aggregated, anonymised statistics. Illustrative synthetic data.' };
    });
  }
}
