import { PrismaClient } from '@prisma/client';
import { AGENT_ROSTER } from '../modules/agents/roster';
import { DEFAULT_BANDS } from '../modules/claims/rules';
import { CHART } from '../modules/ledger/chart';
import { STARTING_SETTINGS } from '../modules/ledger/settings';
import { SEED_PRODUCTS, validateDefinition } from '@rokkhok/product-schemas';

/** Stable ids so tests, docs and the web app can refer to seeded entities. */
export const IDS = {
  tenantAlpha: '00000000-0000-4000-8000-0000000000a1',
  tenantBeta: '00000000-0000-4000-8000-0000000000b1',
  orgPlatform: '00000000-0000-4000-8000-000000000001',
  orgAlpha: '00000000-0000-4000-8000-0000000000a2',
  orgBeta: '00000000-0000-4000-8000-0000000000b2',
  orgHospital: '00000000-0000-4000-8000-000000000101',
  orgGarage: '00000000-0000-4000-8000-000000000102',
  orgSurveyor: '00000000-0000-4000-8000-000000000103',
  orgBank: '00000000-0000-4000-8000-000000000104',
  orgBroker: '00000000-0000-4000-8000-000000000105',
  orgCorporate: '00000000-0000-4000-8000-0000000000a3',
  orgRegulator: '00000000-0000-4000-8000-000000000106',
} as const;

interface Persona { n: number; name: string; nameBn: string; roles: string[]; org: string; tenant: string | null; scope?: object }
export const PERSONAS: Persona[] = [
  { n: 1, name: 'Nadia Platform Admin', nameBn: 'নাদিয়া (প্ল্যাটফর্ম অ্যাডমিন)', roles: ['PLATFORM_ADMIN'], org: IDS.orgPlatform, tenant: null },
  { n: 2, name: 'Imran (Alpha Insurer Admin)', nameBn: 'ইমরান (আলফা অ্যাডমিন)', roles: ['INSURER_ADMIN'], org: IDS.orgAlpha, tenant: IDS.tenantAlpha },
  { n: 3, name: 'Farhana (Alpha Product Manager)', nameBn: 'ফারহানা (প্রোডাক্ট ম্যানেজার)', roles: ['PRODUCT_MANAGER'], org: IDS.orgAlpha, tenant: IDS.tenantAlpha },
  { n: 4, name: 'Hasan (Alpha Head of Underwriting)', nameBn: 'হাসান (আন্ডাররাইটিং প্রধান)', roles: ['HEAD_OF_UNDERWRITING', 'UNDERWRITER'], org: IDS.orgAlpha, tenant: IDS.tenantAlpha },
  { n: 5, name: 'Shirin (Alpha Claims Officer)', nameBn: 'শিরিন (ক্লেইম অফিসার)', roles: ['CLAIMS_OFFICER'], org: IDS.orgAlpha, tenant: IDS.tenantAlpha },
  { n: 6, name: 'Tariq (Alpha Claims Manager)', nameBn: 'তারিক (ক্লেইম ম্যানেজার)', roles: ['CLAIMS_MANAGER'], org: IDS.orgAlpha, tenant: IDS.tenantAlpha },
  { n: 7, name: 'Joya (Alpha Finance Maker)', nameBn: 'জয়া (ফাইন্যান্স মেকার)', roles: ['FINANCE_MAKER'], org: IDS.orgAlpha, tenant: IDS.tenantAlpha },
  { n: 8, name: 'Kabir (Alpha Finance Checker)', nameBn: 'কবির (ফাইন্যান্স চেকার)', roles: ['FINANCE_CHECKER'], org: IDS.orgAlpha, tenant: IDS.tenantAlpha },
  { n: 9, name: 'Mahmud (Alpha CEO)', nameBn: 'মাহমুদ (সিইও)', roles: ['EXECUTIVE'], org: IDS.orgAlpha, tenant: IDS.tenantAlpha },
  { n: 10, name: 'Lutfa (Alpha Compliance)', nameBn: 'লুৎফা (কমপ্লায়েন্স)', roles: ['COMPLIANCE'], org: IDS.orgAlpha, tenant: IDS.tenantAlpha },
  { n: 11, name: 'Anwar (Beta Insurer Admin)', nameBn: 'আনোয়ার (বিটা অ্যাডমিন)', roles: ['INSURER_ADMIN'], org: IDS.orgBeta, tenant: IDS.tenantBeta },
  { n: 12, name: 'Rafiq (Demo City Hospital Desk)', nameBn: 'রফিক (হাসপাতাল ডেস্ক)', roles: ['HOSPITAL_DESK'], org: IDS.orgHospital, tenant: null, scope: { hospitalOrgId: IDS.orgHospital } },
  { n: 13, name: 'Salam (Demo Motors Garage)', nameBn: 'সালাম (গ্যারেজ)', roles: ['GARAGE_USER'], org: IDS.orgGarage, tenant: null, scope: { garageOrgId: IDS.orgGarage } },
  { n: 14, name: 'Delwar (Surveyor)', nameBn: 'দেলোয়ার (সার্ভেয়ার)', roles: ['SURVEYOR'], org: IDS.orgSurveyor, tenant: null },
  { n: 15, name: 'Rina (Alpha Life Agent)', nameBn: 'রিনা (লাইফ এজেন্ট)', roles: ['AGENT'], org: IDS.orgAlpha, tenant: IDS.tenantAlpha },
  { n: 16, name: 'Sumon (Demo Bank RM)', nameBn: 'সুমন (ব্যাংক আরএম)', roles: ['BANK_RM'], org: IDS.orgBank, tenant: null },
  { n: 17, name: 'Tanvir (Demo Broker)', nameBn: 'তানভীর (ব্রোকার)', roles: ['BROKER_USER'], org: IDS.orgBroker, tenant: null },
  { n: 18, name: 'Shapla (Demo Textile HR)', nameBn: 'শাপলা (এইচআর)', roles: ['CORPORATE_HR'], org: IDS.orgCorporate, tenant: IDS.tenantAlpha },
  { n: 19, name: 'Rahima (Customer, Dhaka)', nameBn: 'রহিমা (গ্রাহক, ঢাকা)', roles: ['CUSTOMER'], org: 'CUSTOMER', tenant: null },
  { n: 20, name: 'Karim (Customer, Chattogram)', nameBn: 'করিম (গ্রাহক, চট্টগ্রাম)', roles: ['CUSTOMER'], org: 'CUSTOMER', tenant: null },
  { n: 22, name: 'Nasrin (Beta Claims Manager)', nameBn: 'নাসরিন (বিটা ক্লেইম ম্যানেজার)', roles: ['CLAIMS_MANAGER'], org: IDS.orgBeta, tenant: IDS.tenantBeta },
  { n: 23, name: 'Omar (Beta CEO)', nameBn: 'ওমর (বিটা সিইও)', roles: ['EXECUTIVE'], org: IDS.orgBeta, tenant: IDS.tenantBeta },
  { n: 24, name: 'Parvin (Beta Finance Maker)', nameBn: 'পারভীন (বিটা ফাইন্যান্স মেকার)', roles: ['FINANCE_MAKER'], org: IDS.orgBeta, tenant: IDS.tenantBeta },
  { n: 25, name: 'Quasem (Beta Finance Checker)', nameBn: 'কাসেম (বিটা ফাইন্যান্স চেকার)', roles: ['FINANCE_CHECKER'], org: IDS.orgBeta, tenant: IDS.tenantBeta },
  { n: 26, name: 'Sabina (Beta Life Agent)', nameBn: 'সাবিনা (বিটা লাইফ এজেন্ট)', roles: ['AGENT'], org: IDS.orgBeta, tenant: IDS.tenantBeta },
  { n: 21, name: 'Mizan (Regulator Viewer)', nameBn: 'মিজান (নিয়ন্ত্রক)', roles: ['REGULATOR_VIEWER'], org: IDS.orgRegulator, tenant: null },
];

const TARIFF: [string, string, string, 'DAY' | 'EACH' | 'PACKAGE', number][] = [
  ['ROOM', 'Room charge per day', 'কেবিন ভাড়া (প্রতিদিন)', 'DAY', 4000],
  ['ICU', 'ICU per day', 'আইসিইউ (প্রতিদিন)', 'DAY', 18000],
  ['CONSULT', 'Doctor visit', 'ডাক্তারের ভিজিট', 'EACH', 1500],
  ['CBC', 'Blood test', 'রক্ত পরীক্ষা', 'EACH', 600],
  ['XRAY', 'X-ray', 'এক্স-রে', 'EACH', 1200],
  ['ULTRA', 'Ultrasound', 'আল্ট্রাসনোগ্রাম', 'EACH', 2500],
  ['SURGERY', 'Surgery', 'অপারেশন', 'PACKAGE', 60000],
  ['CAESAR', 'Caesarean delivery package', 'সিজারিয়ান প্যাকেজ', 'PACKAGE', 55000],
];

export const mobileOf = (n: number) => `+88017000000${String(n).padStart(2, '0')}`;

/** Idempotent. Runs with RLS bypass because it provisions data across tenants. */
export async function seedDemo(prisma: PrismaClient) {
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.bypass', 'on', true)`;

    await tx.tenant.upsert({ where: { id: IDS.tenantAlpha }, update: {}, create: { id: IDS.tenantAlpha, code: 'ALPHA', name: 'Alpha Demo Insurance Ltd', nameBn: 'আলফা ডেমো ইন্স্যুরেন্স লিমিটেড' } });
    await tx.tenant.upsert({ where: { id: IDS.tenantBeta }, update: { coreMode: 'LEGACY' }, create: { id: IDS.tenantBeta, coreMode: 'LEGACY', code: 'BETA', name: 'Beta Demo Life Insurance Ltd', nameBn: 'বিটা ডেমো লাইফ ইন্স্যুরেন্স লিমিটেড' } });

    const orgs = [
      { id: IDS.orgPlatform, type: 'PLATFORM', name: 'Rokkhok Platform', nameBn: 'রক্ষক প্ল্যাটফর্ম', tenantId: null },
      { id: IDS.orgAlpha, type: 'INSURER', name: 'Alpha Demo Insurance Ltd', nameBn: 'আলফা ডেমো ইন্স্যুরেন্স', tenantId: IDS.tenantAlpha },
      { id: IDS.orgBeta, type: 'INSURER', name: 'Beta Demo Life Insurance Ltd', nameBn: 'বিটা ডেমো লাইফ', tenantId: IDS.tenantBeta },
      { id: IDS.orgHospital, type: 'HOSPITAL', name: 'Demo City Hospital', nameBn: 'ডেমো সিটি হাসপাতাল', tenantId: null },
      { id: IDS.orgGarage, type: 'GARAGE', name: 'Demo Motors Garage', nameBn: 'ডেমো মোটরস গ্যারেজ', tenantId: null },
      { id: IDS.orgSurveyor, type: 'SURVEYOR_FIRM', name: 'Demo Surveyors Ltd', nameBn: 'ডেমো সার্ভেয়ার্স', tenantId: null },
      { id: IDS.orgBank, type: 'BANK_CORPORATE_AGENT', name: 'Demo Bank PLC', nameBn: 'ডেমো ব্যাংক', tenantId: null },
      { id: IDS.orgBroker, type: 'BROKER', name: 'Demo Insurance Brokers Ltd', nameBn: 'ডেমো ব্রোকার্স', tenantId: null },
      { id: IDS.orgCorporate, type: 'CORPORATE', name: 'Demo Textile Mills Ltd', nameBn: 'ডেমো টেক্সটাইল মিলস', tenantId: IDS.tenantAlpha },
      { id: IDS.orgRegulator, type: 'REGULATOR', name: 'Demo Regulator (read-only)', nameBn: 'ডেমো নিয়ন্ত্রক', tenantId: null },
    ] as const;
    for (const o of orgs) {
      await tx.organization.upsert({ where: { id: o.id }, update: {}, create: { ...o, type: o.type as never } });
    }

    for (const p of PERSONAS) {
      const mobile = mobileOf(p.n);
      const user = await tx.user.upsert({ where: { mobile }, update: { name: p.name, nameBn: p.nameBn }, create: { mobile, name: p.name, nameBn: p.nameBn } });
      let orgId = p.org;
      if (p.org === 'CUSTOMER') {
        const existing = await tx.membership.findFirst({ where: { userId: user.id } });
        orgId = existing?.organizationId ?? (await tx.organization.create({ data: { type: 'CUSTOMER', name: `Customer ${p.name}` } })).id;
      }
      await tx.membership.upsert({
        where: { userId_organizationId: { userId: user.id, organizationId: orgId } },
        update: { roles: p.roles, scope: p.scope ?? {} },
        create: { userId: user.id, organizationId: orgId, tenantId: p.tenant, roles: p.roles, scope: p.scope ?? {}, isDefault: true },
      });
      if (p.roles.includes('CUSTOMER')) {
        const ucid = p.n === 19 ? 'RKK-DEMO1-RAHMA' : 'RKK-DEMO2-KARM1';
        await tx.party.upsert({
          where: { userId: user.id }, update: { ucid },
          create: { ucid, fullName: p.name.split(' (')[0], fullNameBn: p.nameBn.split(' (')[0], mobile, userId: user.id },
        });
      }
    }

    // One UCID, two insurers: Rahima is a customer of both Alpha and Beta under different customer numbers.
    const rahima = await tx.party.findUniqueOrThrow({ where: { ucid: 'RKK-DEMO1-RAHMA' } });
    const karim = await tx.party.findUniqueOrThrow({ where: { ucid: 'RKK-DEMO2-KARM1' } });
    const links = [
      { tenantId: IDS.tenantAlpha, partyId: rahima.id, insurerCustomerNo: 'ALPHA-C-0001' },
      { tenantId: IDS.tenantBeta, partyId: rahima.id, insurerCustomerNo: 'BETA-9001' },
      { tenantId: IDS.tenantAlpha, partyId: karim.id, insurerCustomerNo: 'ALPHA-C-0002' },
    ];
    for (const l of links) {
      await tx.policyholderLink.upsert({ where: { tenantId_partyId: { tenantId: l.tenantId, partyId: l.partyId } }, update: {}, create: l });
    }

    // Illustrative products (NOT actuarial), seeded as LIVE with maker/checker and a placeholder approval ref.
    const userByN = async (n: number) => (await tx.user.findUniqueOrThrow({ where: { mobile: mobileOf(n) } })).id;
    // Chart of accounts and AI staff cards. Each licence is signed by that insurer's CEO.
    for (const [tenantId, ceo] of [[IDS.tenantAlpha, 9], [IDS.tenantBeta, 23]] as const) {
      await tx.ledgerAccount.createMany({ data: CHART.map((c) => ({ tenantId, ...c })), skipDuplicates: true });
      const signer = await userByN(ceo);
      await tx.agent.createMany({
        skipDuplicates: true,
        data: AGENT_ROSTER.map(({ limitPaisa, dailyBudgetMicroUsd, ...a }) => {
          const live = ['R1', 'R2', 'R3'].includes(a.release) || a.code === 'voice_guide';
          return { tenantId, ...a, status: live ? 'ACTIVE' : 'PLANNED', limitPaisa: BigInt(limitPaisa), dailyBudgetMicroUsd: BigInt(dailyBudgetMicroUsd), signedByUserId: live ? signer : null, licenceExpiresAt: live ? new Date('2027-12-31T18:00:00Z') : null };
        }),
      });
    }
    // Approval limits: proposed by one person, approved by the CEO, like every later change.
    for (const [tenantId, proposer, ceo] of [[IDS.tenantAlpha, 6, 9], [IDS.tenantBeta, 22, 23]] as const)
      await tx.authorityMatrix.createMany({ skipDuplicates: true, data: await Promise.all((['CLAIM', 'PREAUTH'] as const).map(async (scope) => ({ tenantId, scope, versionNo: 1, bands: DEFAULT_BANDS[scope] as never, status: 'ACTIVE', reason: 'Starting limits', proposedByUserId: await userByN(proposer), decidedByUserId: await userByN(ceo), decidedAt: new Date('2026-01-01T00:00:00Z') }))) });
    // Finance rules with a start date (ADR-019), also with two signatures.
    for (const [tenantId, proposer, ceo] of [[IDS.tenantAlpha, 7, 9], [IDS.tenantBeta, 22, 23]] as const) {
      const [by, ok] = [await userByN(proposer), await userByN(ceo)];
      await tx.datedSetting.createMany({ skipDuplicates: true, data: Object.entries(STARTING_SETTINGS).map(([key, s]) => ({ tenantId, key, versionNo: 1, value: s.value as never, effectiveFrom: new Date('2025-12-31T18:00:00Z'), status: 'APPROVED', reason: s.reason, proposedByUserId: by, decidedByUserId: ok, decidedAt: new Date('2025-12-31T18:00:00Z') })) });
    }
    // Prices agreed with the demo hospital (invented figures).
    await tx.tariffItem.createMany({ skipDuplicates: true, data: TARIFF.map(([code, name, nameBn, unit, taka]) => ({ tenantId: IDS.tenantAlpha, providerOrgId: IDS.orgHospital, code, name, nameBn, unit, maxPaisa: BigInt(taka * 100) })) });
    const approvers: Record<string, { maker: number; checker: number }> = { ALPHA: { maker: 3, checker: 4 }, BETA: { maker: 11, checker: 11 } };
    for (const sp of SEED_PRODUCTS) {
      const parsed = validateDefinition(sp.definition);
      if (!parsed.ok) throw new Error(`Seed product invalid: ${JSON.stringify(parsed.issues)}`);
      const def = parsed.definition;
      const tenantId = sp.tenantCode === 'ALPHA' ? IDS.tenantAlpha : IDS.tenantBeta;
      const who = approvers[sp.tenantCode];
      const product = await tx.product.upsert({ where: { tenantId_code: { tenantId, code: def.code } }, update: {}, create: { tenantId, code: def.code, line: def.line } });
      const exists = await tx.productVersion.findUnique({ where: { productId_versionNo: { productId: product.id, versionNo: 1 } } });
      if (exists) continue;
      const v = await tx.productVersion.create({
        data: {
          tenantId, productId: product.id, versionNo: 1, status: 'LIVE', definition: def as never, changeNote: 'Seed (illustrative rates)',
          regulatoryApprovalRef: `DEMO-REF-${def.code}`, makerUserId: await userByN(who.maker), submittedByUserId: await userByN(who.maker),
          checkerUserId: await userByN(who.checker), effectiveFrom: new Date('2026-01-01T00:00:00Z'),
        },
      });
      await tx.productTestCase.createMany({ data: sp.tests.map((t) => ({ tenantId, productVersionId: v.id, name: t.name, input: t.input as never, expect: t.expect as never })) });
    }

    // Distribution: licensed intermediaries and regulation-aware commission rules (illustrative rates, verify with IDRA).
    const NON_LIFE_AGENT_REASON = 'Individual non-life agent licences were discontinued from 1 Jan 2026; non-life commission goes only to licensed brokers and corporate agents (verify with IDRA and counsel).';
    const rules: { line: string; type: string; allowed: boolean; first: number; renew: number; reason?: string }[] = [
      { line: 'LIFE', type: 'AGENT', allowed: true, first: 3000, renew: 500 },
      { line: 'LIFE', type: 'BANK_CA', allowed: true, first: 2000, renew: 300 },
      { line: 'LIFE', type: 'BROKER', allowed: true, first: 1500, renew: 250 },
      ...['HEALTH', 'MOTOR'].flatMap((line) => [
        { line, type: 'AGENT', allowed: false, first: 0, renew: 0, reason: NON_LIFE_AGENT_REASON },
        { line, type: 'BANK_CA', allowed: true, first: 1000, renew: 1000 },
        { line, type: 'BROKER', allowed: true, first: 1500, renew: 1000 },
      ]),
    ];
    for (const tenantId of [IDS.tenantAlpha, IDS.tenantBeta]) {
      for (const r of rules) {
        await tx.commissionRule.upsert({
          where: { tenantId_line_intermediaryType: { tenantId, line: r.line, intermediaryType: r.type } },
          update: { allowed: r.allowed, firstYearBps: r.first, renewalBps: r.renew, reason: r.reason ?? null },
          create: { tenantId, line: r.line, intermediaryType: r.type, allowed: r.allowed, firstYearBps: r.first, renewalBps: r.renew, reason: r.reason ?? null },
        });
      }
    }
    const inter = [
      { n: 15, tenantId: IDS.tenantAlpha, org: IDS.orgAlpha, type: 'AGENT', licence: 'DEMO-AG-0015' },
      { n: 26, tenantId: IDS.tenantBeta, org: IDS.orgBeta, type: 'AGENT', licence: 'DEMO-AG-0026' },
      { n: 16, tenantId: IDS.tenantBeta, org: IDS.orgBank, type: 'BANK_CA', licence: 'DEMO-CA-0016' },
      { n: 16, tenantId: IDS.tenantAlpha, org: IDS.orgBank, type: 'BANK_CA', licence: 'DEMO-CA-0016' },
      { n: 17, tenantId: IDS.tenantAlpha, org: IDS.orgBroker, type: 'BROKER', licence: 'DEMO-BR-0017' },
      { n: 17, tenantId: IDS.tenantBeta, org: IDS.orgBroker, type: 'BROKER', licence: 'DEMO-BR-0017' },
    ];
    for (const i of inter) {
      const userId = (await tx.user.findUniqueOrThrow({ where: { mobile: mobileOf(i.n) } })).id;
      await tx.intermediary.upsert({
        where: { tenantId_userId: { tenantId: i.tenantId, userId } }, update: {},
        create: { tenantId: i.tenantId, userId, orgId: i.org, type: i.type, licenceNo: i.licence, licenceExpiry: new Date('2030-12-31T00:00:00Z') },
      });
    }
  }, { timeout: 60000 });
}
