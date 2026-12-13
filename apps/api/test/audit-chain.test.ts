import { describe, expect, it } from 'vitest';
import { AuditService, GENESIS_HASH, computeHash } from '../src/platform/audit/audit.service';

function buildChain(n: number) {
  const rows: any[] = [];
  let prev = GENESIS_HASH;
  for (let seq = 1; seq <= n; seq++) {
    const base = { prevHash: prev, seq, tenantId: 't1', actorUserId: 'u', actorOrgId: 'o', action: `a${seq}`, entityType: 'x', entityId: String(seq), reason: null, before: null, after: { n: seq }, correlationId: null, createdAt: new Date(1_700_000_000_000 + seq) };
    const hash = computeHash(base);
    rows.push({ ...base, hash, chainKey: 't1' });
    prev = hash;
  }
  return rows;
}
const fakeTx = (rows: any[]) => ({ auditEvent: { findMany: async () => rows } }) as any;

describe('audit hash chain', () => {
  const svc = new AuditService({} as any);
  it('verifies an intact chain', async () => {
    expect(await svc.verify(fakeTx(buildChain(5)), 't1')).toEqual({ ok: true, count: 5, brokenAt: null });
  });
  it('detects an edited event', async () => {
    const rows = buildChain(5); rows[2] = { ...rows[2], action: 'tampered' };
    expect((await svc.verify(fakeTx(rows), 't1')).brokenAt).toBe(3);
  });
  it('detects a deleted event', async () => {
    const rows = buildChain(5); rows.splice(1, 1);
    expect((await svc.verify(fakeTx(rows), 't1')).ok).toBe(false);
  });
  it('is insensitive to JSON key order', () => {
    const base = { prevHash: '0', seq: 1, tenantId: null, actorUserId: null, actorOrgId: null, action: 'a', entityType: null, entityId: null, reason: null, correlationId: null, createdAt: new Date(0) };
    expect(computeHash({ ...base, before: null, after: { a: 1, b: 2 } })).toBe(computeHash({ ...base, before: null, after: { b: 2, a: 1 } }));
  });
});
