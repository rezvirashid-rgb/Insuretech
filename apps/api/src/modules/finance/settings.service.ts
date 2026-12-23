import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { endOf } from '@rokkhok/kernel';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { LedgerService } from '../ledger/ledger.service';
import { RecordsService } from '../ledger/records.service';
import { SETTINGS, SETTING_KEYS, settingAt, type SettingKey } from '../ledger/settings';

/** Finance rules with a start date and two signatures. The past is never recalculated: a version starts in an open month. */
@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly clock: ClockService, private readonly records: RecordsService, private readonly ledger: LedgerService) {}

  async list(tenantId: string) {
    const now = await this.clock.now(tenantId);
    return this.prisma.withTenant(tenantId, async (tx) => {
      const rows = await tx.datedSetting.findMany({ orderBy: [{ key: 'asc' }, { versionNo: 'desc' }] });
      const names = new Map((await tx.user.findMany({ where: { id: { in: rows.flatMap((r) => [r.proposedByUserId, r.decidedByUserId ?? r.proposedByUserId]) } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
      const active = new Set<string>();
      for (const k of SETTING_KEYS) { const s = await settingAt(tx, tenantId, k, now); if (s) active.add(s.id); }
      return rows.map((r) => ({ ...r, active: active.has(r.id), proposedBy: names.get(r.proposedByUserId) ?? null, decidedBy: r.decidedByUserId ? names.get(r.decidedByUserId) ?? null : null }));
    });
  }

  async propose(a: AuthContext, cid: string, b: { key: SettingKey; value: unknown; effectiveFrom: Date; reason: string }) {
    const parsed = SETTINGS[b.key].safeParse(b.value);
    if (!parsed.success) throw new BadRequestException({ message: parsed.error.issues[0].message, issues: parsed.error.issues });
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      await this.assertStart(await this.ledger.closedTo(tx, a.tenantId!), b.key, b.effectiveFrom, now);
      if (await tx.datedSetting.count({ where: { key: b.key, status: 'PROPOSED' } })) throw new ConflictException('Another change of this rule is already waiting for a decision');
      const last = await tx.datedSetting.findFirst({ where: { key: b.key }, orderBy: { versionNo: 'desc' } });
      const s = await tx.datedSetting.create({ data: { tenantId: a.tenantId!, key: b.key, versionNo: (last?.versionNo ?? 0) + 1, value: parsed.data as Prisma.InputJsonValue, effectiveFrom: b.effectiveFrom, status: 'PROPOSED', reason: b.reason, proposedByUserId: a.userId } });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'setting.proposed', entityType: 'dated_setting', entityId: s.id, after: { key: b.key, value: parsed.data, effectiveFrom: b.effectiveFrom.toISOString() }, reason: b.reason, correlationId: cid });
      return s;
    });
  }

  async decide(a: AuthContext, cid: string, id: string, accept: boolean, note: string) {
    const now = await this.clock.now(a.tenantId);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const s = await tx.datedSetting.findUnique({ where: { id } });
      if (!s) throw new NotFoundException('Proposal not found');
      if (s.status !== 'PROPOSED') throw new ConflictException(`This proposal is ${s.status}`);
      if (s.proposedByUserId === a.userId) throw new ForbiddenException('Nobody may approve their own change');
      if (accept) await this.assertStart(await this.ledger.closedTo(tx, a.tenantId!), s.key as SettingKey, s.effectiveFrom, now);
      const u = await tx.datedSetting.update({ where: { id }, data: { status: accept ? 'APPROVED' : 'REFUSED', decidedByUserId: a.userId, decidedAt: now } });
      await this.records.decide(tx, { tenantId: a.tenantId!, kind: 'SETTING_CHANGE', subjectType: 'dated_setting', subjectId: id, outcome: accept ? 'APPROVED' : 'REFUSED', by: { type: 'PERSON', userId: a.userId, authority: 'EXECUTIVE' }, at: now, reason: note });
      await this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: accept ? 'setting.approved' : 'setting.refused', entityType: 'dated_setting', entityId: id, reason: note, correlationId: cid });
      return u;
    });
  }

  private assertStart(closed: string | null, key: SettingKey, from: Date, now: Date) {
    if (closed && from < endOf(closed)) throw new ConflictException(`The books are closed up to ${closed}; a change can only start after that`);
    if (key === 'TREATY' && from <= now) throw new ConflictException('A treaty starts in the future: policies already sold keep the treaty of their first day');
  }
}
