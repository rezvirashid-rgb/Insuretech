import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Prisma } from '@prisma/client';
import { PrismaService, Tx } from '../prisma/prisma.service';

export interface AuditInput {
  tenantId: string | null;
  actorUserId?: string | null;
  actorOrgId?: string | null;
  action: string;
  entityType?: string;
  entityId?: string;
  reason?: string;
  before?: unknown;
  after?: unknown;
  correlationId?: string | null;
}

export const GENESIS_HASH = '0'.repeat(64);

export function canonical(value: unknown): string {
  if (value === undefined || value === null) return 'null';
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (typeof value === 'object') {
    const o = value as Record<string, unknown>;
    return '{' + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ':' + canonical(o[k])).join(',') + '}';
  }
  return JSON.stringify(value);
}

export interface HashableEvent {
  prevHash: string; seq: number; tenantId: string | null; actorUserId: string | null; actorOrgId: string | null;
  action: string; entityType: string | null; entityId: string | null; reason: string | null;
  before: unknown; after: unknown; correlationId: string | null; createdAt: Date;
}
export function computeHash(e: HashableEvent): string {
  return createHash('sha256').update(canonical([
    e.prevHash, e.seq, e.tenantId, e.actorUserId, e.actorOrgId, e.action, e.entityType, e.entityId,
    e.reason, e.before, e.after, e.correlationId, e.createdAt.toISOString(),
  ])).digest('hex');
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Appends to the hash chain. Must be called inside a transaction already scoped to the
   * event's tenant (or bypass for platform events). Serialised per chain by an advisory lock.
   */
  async record(tx: Tx, input: AuditInput) {
    const chainKey = input.tenantId ?? 'platform';
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${chainKey}))`;
    const last = await tx.auditEvent.findFirst({ where: { chainKey }, orderBy: { seq: 'desc' } });
    const seq = (last?.seq ?? 0) + 1;
    const prevHash = last?.hash ?? GENESIS_HASH;
    const createdAt = new Date();
    const ev: HashableEvent = {
      prevHash, seq, tenantId: input.tenantId, actorUserId: input.actorUserId ?? null,
      actorOrgId: input.actorOrgId ?? null, action: input.action, entityType: input.entityType ?? null,
      entityId: input.entityId ?? null, reason: input.reason ?? null, before: input.before ?? null,
      after: input.after ?? null, correlationId: input.correlationId ?? null, createdAt,
    };
    const hash = computeHash(ev);
    return tx.auditEvent.create({
      data: {
        tenantId: ev.tenantId, chainKey, seq, actorUserId: ev.actorUserId, actorOrgId: ev.actorOrgId,
        action: ev.action, entityType: ev.entityType, entityId: ev.entityId, reason: ev.reason,
        before: (ev.before ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        after: (ev.after ?? Prisma.JsonNull) as Prisma.InputJsonValue,
        correlationId: ev.correlationId, prevHash, hash, createdAt,
      },
    });
  }

  /** Recomputes the chain. Returns the first broken sequence number, or null if intact. */
  async verify(tx: Tx, chainKey: string): Promise<{ ok: boolean; count: number; brokenAt: number | null }> {
    const rows = await tx.auditEvent.findMany({ where: { chainKey }, orderBy: { seq: 'asc' } });
    let prev = GENESIS_HASH;
    for (const r of rows) {
      const expected = computeHash({
        prevHash: prev, seq: r.seq, tenantId: r.tenantId, actorUserId: r.actorUserId, actorOrgId: r.actorOrgId,
        action: r.action, entityType: r.entityType, entityId: r.entityId, reason: r.reason,
        before: r.before, after: r.after, correlationId: r.correlationId, createdAt: r.createdAt,
      });
      if (r.prevHash !== prev || r.hash !== expected) return { ok: false, count: rows.length, brokenAt: r.seq };
      prev = r.hash;
    }
    return { ok: true, count: rows.length, brokenAt: null };
  }
}
