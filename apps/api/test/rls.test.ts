import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/platform/prisma/prisma.service';
import { IDS } from '../prisma/seed';

let prisma: PrismaService;
beforeAll(async () => { prisma = new PrismaService(); await prisma.$connect(); });
afterAll(async () => { await prisma.$disconnect(); });

describe('Postgres row-level security (ADR-002)', () => {
  it('connects as a role that cannot bypass RLS', async () => {
    const [r] = await prisma.$queryRaw<{ rolsuper: boolean; rolbypassrls: boolean }[]>`
      SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`;
    expect(r.rolsuper).toBe(false);
    expect(r.rolbypassrls).toBe(false);
  });

  it('a tenant sees only its own policyholder links', async () => {
    const alpha = await prisma.withTenant(IDS.tenantAlpha, (tx) => tx.policyholderLink.findMany());
    const beta = await prisma.withTenant(IDS.tenantBeta, (tx) => tx.policyholderLink.findMany());
    const a = alpha.map((l) => l.insurerCustomerNo), b = beta.map((l) => l.insurerCustomerNo);
    expect(a).toEqual(expect.arrayContaining(['ALPHA-C-0001', 'ALPHA-C-0002']));
    expect(b).toContain('BETA-9001');
    expect(a.every((n) => n.startsWith('ALPHA'))).toBe(true);
    expect(b.every((n) => n.startsWith('BETA'))).toBe(true);
  });

  it('with no tenant context nothing is visible, and context does not leak across pooled connections', async () => {
    await prisma.withTenant(IDS.tenantAlpha, (tx) => tx.policyholderLink.findMany());
    for (let i = 0; i < 5; i++) expect(await prisma.policyholderLink.findMany()).toHaveLength(0);
  });

  it('rejects writing a row that belongs to another tenant', async () => {
    const party = await prisma.withSystem('test', (tx) => tx.party.findFirstOrThrow());
    await expect(
      prisma.withTenant(IDS.tenantAlpha, (tx) =>
        tx.policyholderLink.create({ data: { tenantId: IDS.tenantBeta, partyId: party.id, insurerCustomerNo: 'EVIL-1' } })),
    ).rejects.toThrow();
  });

  it('cannot update or delete another tenant row (silently affects zero rows)', async () => {
    const before = await prisma.withTenant(IDS.tenantBeta, (tx) => tx.policyholderLink.count());
    const r = await prisma.withTenant(IDS.tenantAlpha, (tx) => tx.policyholderLink.deleteMany({ where: { insurerCustomerNo: 'BETA-9001' } }));
    const u = await prisma.withTenant(IDS.tenantAlpha, (tx) => tx.policyholderLink.updateMany({ where: { insurerCustomerNo: 'BETA-9001' }, data: { insurerCustomerNo: 'HACKED' } }));
    expect(r.count).toBe(0);
    expect(u.count).toBe(0);
    expect(await prisma.withTenant(IDS.tenantBeta, (tx) => tx.policyholderLink.count())).toBe(before);
  });

  it('shows shared organizations plus own tenant organizations, never another insurer', async () => {
    const orgs = await prisma.withTenant(IDS.tenantAlpha, (tx) => tx.organization.findMany());
    const ids = orgs.map((o) => o.id);
    expect(ids).toContain(IDS.orgAlpha);
    expect(ids).toContain(IDS.orgHospital);
    expect(ids).not.toContain(IDS.orgBeta);
  });

  it('platform (tenantless) audit events are invisible to tenants', async () => {
    await prisma.withSystem('test', (tx) => tx.auditEvent.create({ data: { tenantId: null, chainKey: 'platform-test', seq: Date.now() % 1e9, action: 'x', prevHash: '0', hash: '1' } }));
    const seen = await prisma.withTenant(IDS.tenantAlpha, (tx) => tx.auditEvent.findMany({ where: { chainKey: 'platform-test' } }));
    expect(seen).toHaveLength(0);
  });

  it('audit log is append-only for the runtime role', async () => {
    await expect(prisma.withSystem('test', (tx) => tx.auditEvent.updateMany({ data: { action: 'tampered' } }))).rejects.toThrow();
    await expect(prisma.withSystem('test', (tx) => tx.auditEvent.deleteMany({}))).rejects.toThrow();
  });
});
