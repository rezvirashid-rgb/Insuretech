import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/bootstrap';
import { LedgerService } from '../src/modules/ledger/ledger.service';
import { ClockService } from '../src/platform/clock/clock.service';
import { PrismaService } from '../src/platform/prisma/prisma.service';
import { IDS, mobileOf } from '../src/seed/seed';

let app: INestApplication; let http: ReturnType<typeof request>; let prisma: PrismaService; let clock: ClockService;
const owner = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL_OWNER! });
const A = IDS.tenantAlpha, B = IDS.tenantBeta;
beforeAll(async () => { app = await createApp(); await app.init(); http = request(app.getHttpServer()); prisma = app.get(PrismaService); clock = app.get(ClockService); });
afterAll(async () => { await clock.reset(null); await owner.$disconnect(); await app.close(); });
async function login(n: number) {
  const mobile = mobileOf(n);
  await prisma.withSystem('t', (tx) => tx.otpChallenge.deleteMany({ where: { mobile } }));
  await http.post('/v1/auth/otp/request').send({ mobile }).expect(200);
  return { Authorization: `Bearer ${(await http.post('/v1/auth/otp/verify').send({ mobile, code: '123456' }).expect(200)).body.accessToken}` };
}
const day = (d: number) => new Date(Date.now() + d * 86400000).toISOString();
async function buy(h: any, line: string, input: any, code: string, extra: any = {}) {
  const q = (await http.post('/v1/catalog/quotes').set(h).send({ line, input }).expect(200)).body.find((r: any) => r.productCode === code);
  const p = (await http.post('/v1/me/proposals').set(h).send({ quoteId: q.quoteId, nid: '1990123456789', dob: '1990-05-01', nominees: [], consentAccepted: true, ...extra }).expect(201)).body;
  const i = (await http.post(`/v1/me/policies/${p.id}/pay`).set(h).send({ provider: 'BKASH' }).expect(201)).body;
  await http.post(`/v1/demo/payments/${i.providerRef}/complete`).send({}).expect(200);
  return (await http.get(`/v1/me/policies/${p.id}`).set(h).expect(200)).body;
}
const tb = async (n: number) => (await http.get('/v1/tenant/ledger/trial-balance').set(await login(n)).expect(200)).body;
const line = (account: string, debit: number, credit: number, fund = 'NON_LIFE') => ({ tenantId: A, accountCode: account, debitPaisa: BigInt(debit), creditPaisa: BigInt(credit), fund, businessLine: 'HEALTH' });
/** Writes straight to the tables as the runtime role, going around the service. */
const raw = (lines: ReturnType<typeof line>[], extra: object = {}) => prisma.withTenant(A, async (tx) => {
  const top = await tx.ledgerEntry.findFirst({ orderBy: { seq: 'desc' }, select: { seq: true } });
  const e = await tx.ledgerEntry.create({ data: { tenantId: A, seq: (top?.seq ?? 0) + 1, entryDate: new Date(), kind: 'REVERSAL', description: 'raw', sourceType: 'test', sourceId: randomUUID(), ...extra } });
  for (const [i, l] of lines.entries()) await tx.ledgerLine.create({ data: { ...l, entryId: e.id, lineNo: i + 1 } });
  return e;
});

let lifePolicy: any, claimId = '';
describe('one life through the core: buy → change nominee → claim → pay → cancel another policy', () => {
  it('a new policy gets version 1 and balanced entries, split into premium and VAT', async () => {
    const before = await tb(24);
    lifePolicy = await buy(await login(19), 'LIFE', { age: 30, sumAssured: 250000000, termYears: 20 }, 'TERM_LIFE_SECURE', { nominees: [{ name: 'Karim Uddin', relation: 'SPOUSE', sharePct: 100 }] });
    const fin = await login(24);
    const v = (await http.get(`/v1/tenant/policies/${lifePolicy.id}/versions`).set(fin).expect(200)).body;
    expect(v).toHaveLength(1); expect(v[0]).toMatchObject({ versionNo: 1, reason: 'ISSUED', fund: 'LIFE_POLICYHOLDER', status: 'IN_FORCE' });
    const p = v[0].premium; expect(p.net + p.vat + p.stamp + p.fee).toBe(lifePolicy.premiumPaisa); expect(p.total).toBe(lifePolicy.premiumPaisa);
    const e = (await http.get(`/v1/tenant/ledger/entries?policyId=${lifePolicy.id}`).set(fin).expect(200)).body;
    expect(e.map((x: any) => x.kind)).toEqual(['PREMIUM_RECEIVED']); expect(e[0].lines.every((l: any) => l.fund === 'LIFE_POLICYHOLDER')).toBe(true);
    const after = await tb(24); const cash = (t: any) => t.rows.find((r: any) => r.code === '1000').balancePaisa;
    expect(cash(after) - cash(before)).toBe(lifePolicy.premiumPaisa); expect(after.balanced).toBe(true);
  });
  it('the nominee changes on day 20; the policy on day 10 still shows the old one, as known then and as known now', async () => {
    await clock.advance(null, 20 * 86400);
    await http.put(`/v1/me/policies/${lifePolicy.id}/nominees`).set(await login(19)).send({ nominees: [{ name: 'Salma Begum', relation: 'MOTHER', sharePct: 100 }] }).expect(200);
    await clock.advance(null, 10 * 86400);
    const fin = await login(24); const at = async (q: string) => (await http.get(`/v1/tenant/policies/${lifePolicy.id}/as-of?${q}`).set(fin).expect(200)).body;
    expect((await at(`effectiveAt=${day(10)}`)).nominees[0].name).toBe('Karim Uddin');
    expect((await at(`effectiveAt=${day(25)}`)).nominees[0].name).toBe('Salma Begum');
    expect((await at(`effectiveAt=${day(25)}&knownAt=${day(15)}`)).nominees[0].name).toBe('Karim Uddin');
  });
  it('a death on day 10 is paid to the nominee of that day, with a decision and evidence behind every entry', async () => {
    const h = await login(20);
    const body = { policyNumber: lifePolicy.number, deathDate: day(10), cause: 'Accident', documents: ['DEATH_CERTIFICATE', 'NOMINEE_NID', 'CLAIM_FORM'] };
    await http.post('/v1/me/death-claims').set(h).send({ ...body, nomineeName: 'Salma Begum' }).expect(403); // nominee today, but not on the day of death
    claimId = (await http.post('/v1/me/death-claims').set(h).send({ ...body, nomineeName: 'Karim Uddin' }).expect(201)).body.id;
    const mgr = await login(22), ceo = await login(23);
    await http.post(`/v1/tenant/claims/${claimId}/investigation`).set(mgr).send({ outcome: 'CLEARED', note: 'Records verified' }).expect(200);
    await http.post(`/v1/tenant/claims/${claimId}/approve`).set(mgr).send({ note: 'ok' }).expect(200);
    const ok = (await http.post(`/v1/tenant/claims/${claimId}/approve`).set(ceo).send({ note: 'ok' }).expect(200)).body;
    expect(ok.disbursements).toHaveLength(1); const old = (await http.get(`/v1/tenant/policies/${lifePolicy.id}/as-of?effectiveAt=${day(10)}`).set(mgr).expect(200)).body.nominees[0];
    expect(ok.disbursements[0].payeeRef).toContain(old.id);
    await http.post(`/v1/tenant/disbursements/${ok.disbursements[0].id}/instruct`).set(await login(24)).expect(200);
    await http.post(`/v1/tenant/disbursements/${ok.disbursements[0].id}/release`).set(await login(25)).expect(200);
    const e = (await http.get(`/v1/tenant/ledger/entries?claimId=${claimId}`).set(ceo).expect(200)).body;
    expect(e.map((x: any) => x.kind).sort()).toEqual(['CLAIM_APPROVED', 'CLAIM_PAID', 'RESERVE_CHANGED', 'RESERVE_CHANGED']); expect(e.every((x: any) => x.decisionId)).toBe(true);
    const rec = (await http.get(`/v1/tenant/records/${claimId}`).set(ceo).expect(200)).body;
    const kinds = rec.decisions.map((d: any) => d.kind);
    expect(kinds).toEqual(expect.arrayContaining(['CLAIM_INVESTIGATION', 'CLAIM_APPROVAL', 'PAYMENT_RELEASE'])); expect(rec.decisions.filter((d: any) => d.kind !== 'CLAIM_RESERVE').every((d: any) => d.actorType === 'PERSON')).toBe(true);
    expect(rec.evidence.length).toBeGreaterThanOrEqual(3); expect(rec.decisions.find((d: any) => d.kind === 'CLAIM_APPROVAL').evidenceIds.length).toBeGreaterThanOrEqual(3);
  });
  it('cancelling another policy in the free-look window reverses its entry exactly; both books balance and match operations', async () => {
    const h = await login(19); const p = await buy(h, 'HEALTH', { age: 35, plan: 'SILVER' }, 'FAMILY_HEALTH_SHIELD');
    await http.post(`/v1/me/policies/${p.id}/cancel`).set(h).expect(200);
    const fin = await login(7); const e = (await http.get(`/v1/tenant/ledger/entries?policyId=${p.id}`).set(fin).expect(200)).body;
    expect(e.map((x: any) => x.kind).sort()).toEqual(['PREMIUM_RECEIVED', 'REVERSAL']);
    const net: Record<string, number> = {}; for (const x of e) for (const l of x.lines) net[l.account] = (net[l.account] ?? 0) + l.debitPaisa - l.creditPaisa;
    expect(Object.values(net).every((v) => v === 0)).toBe(true);
    expect((await http.get(`/v1/tenant/policies/${p.id}/versions`).set(fin).expect(200)).body.map((v: any) => v.reason)).toEqual(['ISSUED', 'CANCELLED']);
    for (const who of [7, 24]) { const t = await tb(who); expect(t.balanced).toBe(true); expect(t.differencePaisa).toBe(0); expect(t.checks.filter((c: any) => !c.ok)).toEqual([]); }
  });
});

describe('the database itself refuses bad books', () => {
  it('an unbalanced entry, an entry that mixes funds and a one-line entry never commit', async () => {
    await expect(raw([line('1000', 100, 0), line('4000', 0, 99)])).rejects.toThrow(/does not balance/);
    await expect(raw([line('1000', 100, 0), line('4000', 0, 100, 'TAKAFUL_PARTICIPANT')])).rejects.toThrow(/does not balance in fund/);
    await expect(raw([line('1000', 100, 0)])).rejects.toThrow(/fewer than two lines/);
    await expect(raw([line('1000', 100, 100), line('4000', 0, 0)])).rejects.toThrow(/ledger_line_one_side/);
  });
  it('claim money without a decision is refused', async () => {
    await expect(raw([line('5000', 100, 0), line('2300', 0, 100)], { kind: 'CLAIM_APPROVED' })).rejects.toThrow(/ledger_claim_needs_decision/);
  });
  it('a posted entry cannot be edited, deleted or extended, not by the app and not by the owner', async () => {
    const e = await prisma.withTenant(A, (tx) => tx.ledgerEntry.findFirstOrThrow({ include: { lines: true } }));
    await expect(prisma.withTenant(A, (tx) => tx.ledgerLine.update({ where: { id: e.lines[0].id }, data: { debitPaisa: 1n } }))).rejects.toThrow(/permission denied/);
    await expect(prisma.withTenant(A, (tx) => tx.ledgerEntry.delete({ where: { id: e.id } }))).rejects.toThrow(/permission denied/);
    await expect(prisma.withTenant(A, (tx) => tx.ledgerLine.create({ data: { ...line('1000', 5, 0), entryId: e.id, lineNo: 90 } }))).rejects.toThrow(/already posted/);
    await expect(owner.$transaction(async (tx) => { await tx.$executeRaw`SELECT set_config('app.bypass','on',true)`; await tx.ledgerEntry.update({ where: { id: e.id }, data: { description: 'x' } }); })).rejects.toThrow(/append-only/);
  });
  it('AI can never be recorded as approving, rejecting or paying a claim, and nobody can exceed their limit', async () => {
    const d = (x: object) => prisma.withTenant(A, (tx) => tx.decision.create({ data: { tenantId: A, subjectType: 'claim', subjectId: claimId, outcome: 'X', decidedAt: new Date(), ...x } as never }));
    for (const kind of ['CLAIM_APPROVAL', 'CLAIM_REJECTION', 'PAYMENT_RELEASE']) await expect(d({ kind, actorType: 'AGENT', agentCode: 'document_reader', agentRunId: claimId })).rejects.toThrow(/decision_/);
    await expect(d({ kind: 'CLAIM_APPROVAL', actorType: 'PERSON', actorUserId: claimId, amountPaisa: 101n, limitPaisa: 100n })).rejects.toThrow(/decision_within_limit/);
  });
  it('insurer A sees nothing of insurer B: ledger, versions, decisions, evidence', async () => {
    const other = await prisma.withTenant(A, async (tx) => [await tx.ledgerEntry.count({ where: { tenantId: B } }), await tx.ledgerLine.count({ where: { tenantId: B } }), await tx.policyVersion.count({ where: { tenantId: B } }), await tx.decision.count({ where: { tenantId: B } }), await tx.evidence.count({ where: { tenantId: B } }), await tx.agent.count({ where: { tenantId: B } })]);
    expect(other).toEqual([0, 0, 0, 0, 0, 0]);
    await http.get(`/v1/tenant/policies/${lifePolicy.id}/versions`).set(await login(7)).expect(404);
    await http.get('/v1/tenant/ledger/trial-balance').set(await login(5)).expect(403); // claims staff do not read the books
    await http.get('/v1/tenant/ledger/trial-balance').set(await login(19)).expect(403);
  });
  it('twenty entries at the same moment get twenty different numbers without a gap', async () => {
    const svc = app.get(LedgerService); const seq = () => prisma.withTenant(A, async (tx) => (await tx.ledgerEntry.findFirst({ orderBy: { seq: 'desc' } }))!.seq);
    const start = await seq(); const lines = [{ account: '1000', debit: 100, credit: 0, fund: 'NON_LIFE' }, { account: '4000', debit: 0, credit: 100, fund: 'NON_LIFE' }];
    const post = (l: typeof lines) => prisma.withTenant(A, (tx) => svc.post(tx, { tenantId: A, kind: 'REVERSAL', at: new Date(), description: 'load', source: { type: 'load', id: randomUUID() }, lines: l, businessLine: 'HEALTH' }));
    const rows = await Promise.all(Array.from({ length: 20 }, (_, i) => post(i % 2 ? lines : lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit })))));
    expect(rows.map((r) => r.seq).sort((x, y) => x - y)).toEqual(Array.from({ length: 20 }, (_, i) => start + i + 1));
  });
});

describe('glass insurer: anyone can check the books', () => {
  const books = async (code = 'ALPHA') => (await http.get(`/v1/public/books/${code}`).expect(200)).body;
  const verifyOffline = async () => {
    const f = join(mkdtempSync(join(tmpdir(), 'books-')), 'alpha.json');
    writeFileSync(f, JSON.stringify((await http.get('/v1/regulator/books/ALPHA').set(await login(21)).expect(200)).body));
    try { return { code: 0, out: execFileSync('node', [resolve(__dirname, '../../../scripts/verify-books.cjs'), f], { encoding: 'utf8' }) }; } catch (e: any) { return { code: e.status as number, out: String(e.stdout) }; }
  };
  it('a seal is public, carries no personal data, and verifies online and offline', async () => {
    const s = (await http.post('/v1/tenant/ledger/seals').set(await login(8)).expect(201)).body; expect(s.sealed).toBe(true);
    await buy(await login(19), 'HEALTH', { age: 30, plan: 'BRONZE' }, 'FAMILY_HEALTH_SHIELD');
    expect((await http.post('/v1/tenant/ledger/seals').set(await login(8)).expect(201)).body.sealNo).toBe(s.sealNo + 1);
    await http.post('/v1/tenant/ledger/seals').set(await login(7)).expect(403);
    const b = await books(); expect(b.ok).toBe(true); expect(b.seals.at(-1).prevHash).toBe(b.seals.at(-2).hash);
    expect(JSON.stringify(b)).not.toMatch(/Rahima|Karim|8801|paisa/i);
    await http.get('/v1/public/books/NOPE').expect(404); await http.get('/v1/regulator/books/ALPHA').set(await login(19)).expect(403);
    const off = await verifyOffline(); expect(off.code, off.out).toBe(0);
  });
  it('someone with full database power changes one old amount: the public check fails and names the seal', async () => {
    const edit = (taka: string) => owner.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.bypass','on',true)`;
      await tx.$executeRawUnsafe('ALTER TABLE ledger_line DISABLE TRIGGER ledger_line_append_only');
      await tx.$executeRawUnsafe(`UPDATE ledger_line SET debit_paisa = debit_paisa ${taka} WHERE debit_paisa > 0 AND entry_id = (SELECT id FROM ledger_entry WHERE tenant_id = '${A}' AND seq = 1)`);
      await tx.$executeRawUnsafe('ALTER TABLE ledger_line ENABLE TRIGGER ledger_line_append_only');
    });
    await edit('- 100');
    try {
      const b = await books(); expect(b.ok).toBe(false); expect(b.brokenSeal).toBe(1);
      expect((await verifyOffline()).code).toBe(1);
      expect((await books('BETA')).ok).toBe(true); // the other insurer is not affected
    } finally { await edit('+ 100'); }
    expect((await books()).ok).toBe(true);
  });
});
