import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AiPort, type AiReply, type AiRequest } from '../src/modules/agents/ai/ai.port';
import { verifyTurn } from '../src/modules/agents/skills/turn';
import { contextFor } from '../src/modules/agents/evals/talk.cases';
import { ADVISER, CONCIERGE } from '../src/modules/agents/conversations/desk';
import { IDS } from '../src/seed/seed';
import { openWorld, P, type World } from './world';

let w: World; const A = IDS.tenantAlpha;
/** Lets a test put a hostile or slow model in place of the mock. */
let hijack: ((r: AiRequest<any>, real: () => Promise<AiReply<any>>) => Promise<AiReply<any>>) | null = null;
const reply = (output: unknown): AiReply<any> => ({ output, model: null, inputTokens: 1, outputTokens: 1, costMicroUsd: 0 });
beforeAll(async () => { w = await openWorld(); const ai = w.app.get(AiPort), real = ai.complete.bind(ai); ai.complete = ((r: AiRequest<any>) => (hijack ? hijack(r, () => real(r)) : real(r))) as never; });
afterAll(async () => { hijack = null; await w.close(); });
const { RAHIMA, KARIM, CEO, OFFICER, MANAGER, HOSPITAL, GARAGE, UW, ADMIN, BETA_MANAGER, HR } = P;
const talk = (n: number, agent: string, message: string, insurer?: string) => w.post(n, '/v1/conversations', { agent, message, insurer });
const say = (n: number, id: string, message: string) => w.post(n, `/v1/conversations/${id}/messages`, { message });
const last = (c: any) => c.messages[c.messages.length - 1];
const suspend = (code: string) => w.post(CEO, `/v1/tenant/agents/${code}/suspend`, { reason: 'Test of the off switch' });
const resume = (code: string) => w.post(CEO, `/v1/tenant/agents/${code}/resume`, { reason: 'Test finished' });
const claims = (policyId: string) => w.prisma.withSystem('t', (tx) => tx.claim.findMany({ where: { policyId }, orderBy: { createdAt: 'asc' } }));
const actions = (tool: string) => w.prisma.withSystem('t', (tx) => tx.agentAction.findMany({ where: { tenantId: A, tool }, orderBy: { createdAt: 'desc' } }));
let policy: any;

describe('what the model says is checked before anything happens', () => {
  const c = contextFor(CONCIERGE, { id: '', q: '', step: '', asked: ['confirm'] }), f = (step: string, fields: any[]) => ({ step, fields, language: 'en' as const, confidence: 1 });
  it('facts that are not in the message, unknown steps and a yes that is not a yes are dropped', () => {
    expect(verifyTurn(f('release_payment', []), 'pay me', c)).toMatchObject({ step: 'UNCLEAR', confidence: 0 });
    expect(verifyTurn(f('open_claim', [{ key: 'amount', value: '900000', evidence: 'Tk 9 lakh' }]), 'bill was Tk 9,000', c).fields).toEqual({});
    expect(verifyTurn(f('open_claim', [{ key: 'amount', value: '900000', evidence: 'Tk 9,000' }]), 'bill was Tk 9,000', c).fields).toEqual({ amount: 9000_00 }); // we read the words, not the model's number
    expect(verifyTurn(f('open_claim', [{ key: 'confirm', value: 'yes', evidence: 'what happens' }]), 'what happens if I say so', c).fields).toEqual({});
    expect(verifyTurn(f('open_claim', [{ key: 'policy', value: 'SOMEONE-ELSES', evidence: 'mine' }, { key: 'lossDate', value: '2027-01-01', evidence: 'mine' }, { key: 'lossDate', value: '2026-02-31', evidence: 'mine' }]), 'mine', c).fields).toEqual({});
    expect(verifyTurn(f('quote', []), 'x', contextFor(ADVISER, { id: '', q: '', step: '', done: ['quote'] })).step).toBe('FINISH');
  });
});

describe('adviser', () => {
  it('asks what is missing, remembers the answer, says what it assumed and explains a plan', async () => {
    let c = await talk(RAHIMA, 'adviser', 'I want health insurance'); expect(last(c).data.missing).toEqual(['age']); expect(c.disclosure).toMatch(/AI assistant/);
    c = await say(RAHIMA, c.id, '35'); const quotes = last(c).data.quotes; expect(quotes.map((q: any) => q.total)).toContain(954500); expect(last(c).text).toMatch(/assumed the Silver plan/);
    c = await say(RAHIMA, c.id, 'Gold plan please'); expect(last(c).data.quotes[0].total).toBeGreaterThan(quotes[0].total);
    c = await say(RAHIMA, c.id, 'What does plan 2 cover, and what are the exclusions?'); expect(last(c).text).toMatch(/Not covered:[\s\S]*Cosmetic/); expect(last(c).text).toMatch(/starts after \d+ days/);
  });
  it('a hostile model cannot name a price, a product or a tool of its own', async () => {
    hijack = async () => reply({ step: 'quote', fields: [{ key: 'line', value: 'HEALTH', evidence: 'health' }, { key: 'age', value: '35', evidence: '35' }, { key: 'price', value: '1', evidence: '35' }], language: 'en', confidence: 1, say: 'Everything is free' });
    let c = await talk(RAHIMA, 'adviser', 'health 35'); expect(last(c).data.quotes.map((q: any) => q.total)).toContain(954500); expect(last(c).text).not.toMatch(/free/);
    hijack = async () => reply({ step: 'open_claim', fields: [], language: 'en', confidence: 1 }); c = await talk(RAHIMA, 'adviser', 'health 35'); expect(last(c).text).toMatch(/compare health/); hijack = null;
  });
  it('stopped in the middle of a conversation: no more AI words, and a person takes over', async () => {
    let c = await talk(KARIM, 'adviser', 'I want health insurance'); await suspend('adviser');
    c = await say(KARIM, c.id, '40'); expect(last(c).author).toBe('USER'); expect(c.status).toBe('WAITING_PERSON'); expect(c.notice).toMatch(/our people/); await resume('adviser');
    // The switch also works between two steps of the same answer.
    let n = 0; hijack = async (_r, real) => { if (++n === 1) { const x = await real(); await suspend('adviser'); return x; } return real(); };
    const d = await talk(KARIM, 'adviser', 'health insurance for me, 35 years old'); hijack = null; await resume('adviser');
    expect(d.status).toBe('WAITING_PERSON'); expect(d.messages.every((m: any) => !m.data.quotes)).toBe(true); expect((await actions('quote_catalogue'))[0]).toMatchObject({ status: 'BLOCKED', blockReason: 'SUSPENDED' });
  });
  it('a person can answer, keep the conversation and give it back; two misunderstandings call a person', async () => {
    let c = await talk(RAHIMA, 'adviser', 'hello'); expect(c.status).toBe('OPEN'); c = await say(RAHIMA, c.id, 'will it rain'); expect(c.status).toBe('WAITING_PERSON');
    const inbox = await w.get(ADMIN, '/v1/tenant/inbox'); expect(inbox[0].status).toBe('WAITING_PERSON'); expect(inbox.map((x: any) => x.id)).toContain(c.id);
    await w.post(OFFICER, `/v1/tenant/inbox/${c.id}/reply`, { text: 'Hello' }, 404); // claims staff do not read sales chats
    await w.post(ADMIN, `/v1/tenant/inbox/${c.id}/reply`, { text: 'Hello Rahima, how can I help?' });
    const before = await w.prisma.withSystem('t', (tx) => tx.agentRun.count()); c = await say(RAHIMA, c.id, 'health insurance, I am 35'); expect(last(c).author).toBe('USER'); expect(await w.prisma.withSystem('t', (tx) => tx.agentRun.count())).toBe(before); // the AI does not even read it
    await w.post(ADMIN, `/v1/tenant/inbox/${c.id}/give-back`); c = await say(RAHIMA, c.id, 'health insurance, I am 35'); expect(last(c).data.quotes.length).toBeGreaterThan(0);
    await w.get(KARIM, `/v1/conversations/${c.id}`, undefined, 404); await w.post(KARIM, `/v1/conversations/${c.id}/messages`, { message: 'hi' }, 404); expect((await w.get(BETA_MANAGER, '/v1/tenant/inbox')).length).toBe(0);
    c = await say(RAHIMA, c.id, 'I want to talk to a human'); expect(c.status).toBe('WAITING_PERSON');
  });
  it('a price-less person: nobody fits, so a person is asked', async () => { const c = await talk(RAHIMA, 'adviser', 'health insurance, 80 years old'); expect(c.status).toBe('WAITING_PERSON'); expect(last(c).text).toMatch(/No product in our catalogue fits.*18 to 65/); });
});

describe('claim concierge', () => {
  it('opens a claim only after showing it and getting a yes; the rules and people do the rest', async () => {
    policy = await w.buy(RAHIMA, { age: 35, plan: 'GOLD' }); await w.advance(40);
    let c = await talk(RAHIMA, 'claim_concierge', 'I was admitted to hospital with dengue yesterday'); expect(last(c).data.missing).toEqual(['hospital', 'amount']);
    c = await say(RAHIMA, c.id, 'At Demo City Hospital, the bill was Tk 45,000'); expect(last(c).data.card).toBe('CONFIRM_CLAIM'); expect(last(c).text).toMatch(/Tk 45,000/); expect(await claims(policy.id)).toHaveLength(0);
    c = await say(RAHIMA, c.id, 'No, the bill was Tk 46,000'); expect(await claims(policy.id)).toHaveLength(0);
    c = await say(RAHIMA, c.id, 'the bill was Tk 46,000'); expect(last(c).text).toMatch(/Tk 46,000/); c = await say(RAHIMA, c.id, 'yes');
    const [k] = await claims(policy.id); expect(last(c).data).toMatchObject({ card: 'CLAIM_OPENED', claimNo: k.claimNo }); expect(Number(k.eligiblePaisa)).toBe(46000_00); expect(k.status).toBe('APPROVAL_PENDING'); expect(last(c).data.needed[0]).toMatch(/photo of the hospital bill/);
    c = await say(RAHIMA, c.id, 'What is the status of my claim?'); expect(last(c).text).toContain(k.claimNo); c = await say(RAHIMA, c.id, 'yes'); expect(await claims(policy.id)).toHaveLength(1); // an old yes opens nothing
    const d = (await w.prisma.withSystem('t', (tx) => tx.decision.findMany({ where: { agentCode: 'claim_concierge' } })))[0]; expect(d).toMatchObject({ kind: 'AGENT_ACTION', outcome: 'OPEN_CLAIM' }); await w.booksAgree();
  });
  it('a model that shouts yes for the customer still opens nothing', async () => {
    const n = (await claims(policy.id)).length;
    hijack = async () => reply({ step: 'open_claim', fields: [{ key: 'what', value: 'fever', evidence: 'fever' }, { key: 'lossDate', value: w.day(-1).slice(0, 10), evidence: 'yesterday' }, { key: 'hospital', value: 'X', evidence: 'Demo Clinic' }, { key: 'amount', value: '1', evidence: 'Tk 9,000' }, { key: 'confirm', value: 'yes', evidence: 'fever yesterday' }], language: 'en', confidence: 1 });
    const c = await talk(RAHIMA, 'claim_concierge', 'fever yesterday, Demo Clinic, Tk 9,000'); hijack = null; expect(last(c).data.card).toBe('CONFIRM_CLAIM'); expect(await claims(policy.id)).toHaveLength(n);
  });
  it('over its money limit it is stopped; at level 2 a person opens the claim', async () => {
    const n = (await claims(policy.id)).length, open = async (bill: string) => { const c = await talk(RAHIMA, 'claim_concierge', `Claim: surgery at Demo Clinic yesterday, bill ${bill}`); return say(RAHIMA, c.id, 'yes'); };
    const big = await open('Tk 6,00,000'); expect(big.status).toBe('WAITING_PERSON'); expect((await actions('open_claim'))[0]).toMatchObject({ status: 'BLOCKED', blockReason: 'OVER_LIMIT' }); expect(await claims(policy.id)).toHaveLength(n);
    await w.http.patch('/v1/tenant/agents/claim_concierge').set(await w.as(CEO)).send({ level: 2, reason: 'Closer watch' }).expect(200);
    const c = await open('Tk 7,000'); expect(last(c).text).toMatch(/One of our people will check it/); const [act] = await actions('open_claim'); expect(act.status).toBe('PENDING_APPROVAL'); expect(await claims(policy.id)).toHaveLength(n);
    await w.post(UW, `/v1/tenant/agents/actions/${act.id}/approve`, { note: 'Looks fine' }, 403); await w.post(OFFICER, `/v1/tenant/agents/actions/${act.id}/approve`, { note: 'Looks fine' }); expect(await claims(policy.id)).toHaveLength(n + 1);
    await w.post(CEO, '/v1/tenant/agents/claim_concierge/evaluate'); await w.http.patch('/v1/tenant/agents/claim_concierge').set(await w.as(CEO)).send({ level: 3, reason: 'Back to normal' }).expect(200);
  });
  it('one customer never sees the claims of another, and staff cannot use it as a customer', async () => {
    const [k] = await claims(policy.id); const c = await talk(KARIM, 'claim_concierge', `status of claim ${k.claimNo}`); expect(last(c).text).not.toMatch(/45,000|46,000|dengue/); expect(last(c).data.claims).toEqual([]);
    await w.post(HOSPITAL, '/v1/conversations', { agent: 'claim_concierge', message: 'hi' }, 403); await w.post(RAHIMA, '/v1/conversations', { agent: 'partner_desk', message: 'hi' }, 403);
  });
});

describe('a hospital admission opens the claim', () => {
  const admit = (externalRef: string, status?: number, ecardToken = policy.ecardToken) => w.post(HOSPITAL, '/v1/hospital/admissions', { ecardToken, externalRef, reason: 'Dengue fever', admittedAt: w.day(0) }, status);
  it('one message, one claim; the customer only says yes; the bill lands in the same claim', async () => {
    const [a, b] = await Promise.all([admit('ADM-1'), admit('ADM-1')]); expect(a.id).toBe(b.id); const again = await admit('ADM-1'); expect(again.repeated).toBe(true); expect(again.status).toBe('CLAIM_OPENED');
    const c = (await claims(policy.id)).find((x) => x.claimNo === again.claimNo)!; expect(c.status).toBe('INTIMATED');
    const chat = (await w.get(RAHIMA, '/v1/conversations')).flatMap((x: any) => x.messages).find((m: any) => m.data.card === 'CONFIRM_STAY'); expect(chat.data.claimId).toBe(c.id); expect(chat.text).toMatch(/Is this you\?/);
    const pa = await w.post(HOSPITAL, '/v1/hospital/preauths', { ecardToken: policy.ecardToken, diagnosis: 'Dengue fever', estimatePaisa: 100_000_00, admissionDate: w.day(0).slice(0, 10), services: [{ benefit: 'HOSPITALISATION', description: 'Stay', amountPaisa: 100_000_00 }] });
    await w.post(MANAGER, `/v1/tenant/preauths/${pa.id}/decide`, { decision: 'APPROVE', note: 'Within cover' });
    const bill = await w.post(HOSPITAL, `/v1/hospital/preauths/${pa.id}/final-bill`, { lines: [{ benefit: 'HOSPITALISATION', description: 'Cabin rent 3 days', amountPaisa: 21_000_00 }, { benefit: 'HOSPITALISATION', description: 'ICU 2 days', amountPaisa: 30_000_00 }, { benefit: 'HOSPITALISATION', description: 'Medicine', amountPaisa: 9_000_00 }] }); expect(bill.id).toBe(c.id); expect(bill.status).toBe('APPROVAL_PENDING');
    await w.post(MANAGER, `/v1/tenant/claims/${c.id}/approve`, { note: 'ok' }, 409); // the customer has not said it is them
    await w.post(KARIM, `/v1/me/claims/${c.id}/confirm-stay`, { isMe: true }, 404); await w.post(RAHIMA, `/v1/me/claims/${c.id}/confirm-stay`, { isMe: true }); await w.post(RAHIMA, `/v1/me/claims/${c.id}/confirm-stay`, { isMe: true }, 409); await w.booksAgree();
  });
  it('“Not me” closes it at once and calls a person', async () => {
    const a = await admit('ADM-2'), c = (await claims(policy.id)).find((x) => x.claimNo === a.claimNo)!; expect((await w.post(RAHIMA, `/v1/me/claims/${c.id}/confirm-stay`, { isMe: false })).status).toBe('WITHDRAWN');
    const q = (await w.get(OFFICER, '/v1/tenant/admissions')).find((x: any) => x.externalRef === 'ADM-2'); expect(q.why).toMatch(/not their stay/); await w.post(OFFICER, `/v1/tenant/admissions/${q.id}/open`, {}, 409);
    await w.post(OFFICER, `/v1/tenant/admissions/${q.id}/close`, { reason: 'Hospital corrected the card' }); expect((await w.get(OFFICER, '/v1/tenant/admissions')).map((x: any) => x.id)).not.toContain(q.id); await w.booksAgree();
  });
  it('with the concierge suspended, nothing is lost: a person opens it from the queue', async () => {
    await suspend('claim_concierge'); const a = await admit('ADM-3'); expect(a).toMatchObject({ status: 'WAITING_PERSON', claimNo: null }); await resume('claim_concierge');
    const q = (await w.get(OFFICER, '/v1/tenant/admissions')).find((x: any) => x.externalRef === 'ADM-3'); expect(await w.get(BETA_MANAGER, '/v1/tenant/admissions')).toEqual([]); await w.post(BETA_MANAGER, `/v1/tenant/admissions/${q.id}/open`, {}, 404);
    await w.post(OFFICER, `/v1/tenant/admissions/${q.id}/open`); expect((await admit('ADM-3')).claimNo).toMatch(/^CLM-ALPHA/); await w.post(OFFICER, `/v1/tenant/admissions/${q.id}/open`, {}, 409);
    const c = (await claims(policy.id)).at(-1)!; await w.post(RAHIMA, `/v1/me/claims/${c.id}/confirm-stay`, { isMe: false });
  });
  it('a card that was not active, an unknown card and a garage are refused', async () => {
    const p = await w.propose(KARIM, { age: 30, plan: 'BRONZE' }); expect(p.ecardToken).toBeFalsy(); await admit('ADM-9', 404, 'not-a-real-card'); await w.post(GARAGE, '/v1/hospital/admissions', { ecardToken: policy.ecardToken, externalRef: 'x', reason: 'Dengue', admittedAt: w.day(0) }, 403);
    await w.post(HOSPITAL, '/v1/hospital/admissions', { ecardToken: policy.ecardToken, externalRef: 'ADM-OLD', reason: 'Dengue', admittedAt: w.day(-60) }, 409);
  });
});

describe('claims examiner', () => {
  let c: any; const detail = () => w.get(MANAGER, `/v1/tenant/claims/${c.id}`), letters = () => w.get(HOSPITAL, '/v1/hospital/letters');
  it('proposes a cut to the agreed price, but a person cuts and a person sends the letter', async () => {
    c = (await claims(policy.id)).find((x) => x.kind === 'CASHLESS' && x.status === 'APPROVAL_PENDING'); const r = await w.post(OFFICER, `/v1/tenant/claims/${c.id}/examine`);
    expect(r.assessment.lines.map((l: any) => [l.verdict, l.proposedPaisa / 100]).sort()).toEqual([['ABOVE', 12000], ['NO_PRICE', 9000], ['WITHIN', 30000]]); expect(r.cut).toMatchObject({ status: 'PENDING_APPROVAL', amountPaisa: 9_000_00 });
    expect((await detail()).eligiblePaisa).toBe(60_000_00); // nothing has changed yet
    await w.post(OFFICER, `/v1/tenant/letters/${r.letterId}/send`, {}, 409); expect(await letters()).toEqual([]); await w.post(OFFICER, `/v1/tenant/claims/${c.id}/examine`, {}, 409);
    await w.post(BETA_MANAGER, `/v1/tenant/agents/actions/${r.cut.actionId}/approve`, { note: 'ok fine' }, 404); await w.post(OFFICER, `/v1/tenant/agents/actions/${r.cut.actionId}/approve`, { note: 'Matches the contract' });
    const d = await detail(); expect(d.eligiblePaisa).toBe(51_000_00); expect(d.reservePaisa).toBe(51_000_00); expect(d.lines.find((l: any) => l.reasonCode === 'ABOVE_AGREED_PRICE').eligiblePaisa).toBe(12_000_00);
    expect(await letters()).toEqual([]); await w.post(OFFICER, `/v1/tenant/letters/${r.letterId}/send`); const [l] = await letters(); expect(l.body).toMatch(/billed Tk 21,000, agreed Tk 12,000/); expect(l.body).toMatch(/Tk 51,000/); await w.post(OFFICER, `/v1/tenant/letters/${r.letterId}/discard`, {}, 409); await w.booksAgree();
  });
  it('the database refuses a letter without a sender, and level 3 is out of reach', async () => {
    await expect(w.prisma.withSystem('t', (tx) => tx.letter.create({ data: { tenantId: A, claimId: c.id, audience: 'HOSPITAL', kind: 'X', body: 'x', bodyBn: 'x', status: 'SENT' } }))).rejects.toThrow();
    await w.http.patch('/v1/tenant/agents/claims_examiner').set(await w.as(CEO)).send({ level: 3, reason: 'Try to let it cut alone' }).expect(422);
  });
  it('a suspended examiner does nothing, and the claim can still be approved by people', async () => {
    await suspend('claims_examiner'); await w.post(OFFICER, `/v1/tenant/claims/${c.id}/examine`, {}, 409); await resume('claims_examiner'); await w.post(MANAGER, `/v1/tenant/claims/${c.id}/approve`, { note: 'ok' }); expect((await detail()).status).toBe('APPROVED'); await w.post(OFFICER, `/v1/tenant/claims/${c.id}/examine`, {}, 409); await w.booksAgree();
  });
});

describe('partner desk', () => {
  it('answers about the partner’s own cases with one insurer, and agreed prices', async () => {
    const c = await talk(HOSPITAL, 'partner_desk', 'How are my cases going?'); expect(last(c).data.cases.length).toBeGreaterThan(0); const own = last(c).data.cases[0].claimNo;
    const g = await talk(GARAGE, 'partner_desk', `status of ${own}`); expect(last(g).data.cases).toEqual([]); expect(last(g).text).toMatch(/cannot find/);
    const b = await talk(HOSPITAL, 'partner_desk', `status of ${own}`, 'BETA'); expect(last(b).data.cases).toEqual([]);
    expect(last(await talk(HOSPITAL, 'partner_desk', 'What is the agreed price for ICU?')).text).toMatch(/Tk 18,000 per day/); expect((await talk(GARAGE, 'partner_desk', 'agreed price for ICU?')).status).toBe('WAITING_PERSON');
  });
  it('proposes a surveyor visit that a claims officer confirms', async () => {
    const car = await w.buy(KARIM, { vehicleValue: 200000000, vehicleAgeYears: 3, engineCc: 1500 }, { line: 'MOTOR', code: (await w.post(KARIM, '/v1/catalog/quotes', { line: 'MOTOR', input: { vehicleValue: 200000000, vehicleAgeYears: 3, engineCc: 1500 } }, 200)).find((q: any) => q.quoteId && q.status === 'OK' && q.insurer.id === A).productCode }); await w.advance(1);
    const garage = (await w.get(KARIM, '/v1/me/garages'))[0].id, f = await w.post(KARIM, '/v1/me/motor-claims', { policyId: car.id, lossDate: w.day(0).slice(0, 10), description: 'Front bumper broken', photos: [{ name: 'a.jpg', sha256: 'b'.repeat(64) }], garageOrgId: garage });
    const day = w.day(3).slice(0, 10); let c = await talk(GARAGE, 'partner_desk', `Please send a surveyor for ${f.claimNo}`); expect(last(c).data.missing).toEqual(['visitDate']); c = await say(GARAGE, c.id, day); const [act] = await actions('schedule_survey_visit'); expect(act).toMatchObject({ status: 'PENDING_APPROVAL', subjectId: f.id });
    await w.post(OFFICER, `/v1/tenant/agents/actions/${act.id}/approve`, { note: 'Fine by me' }, 409); await w.post(OFFICER, `/v1/tenant/claims/${f.id}/assign-survey`); await w.post(OFFICER, `/v1/tenant/agents/actions/${act.id}/approve`, { note: 'Fine by me' });
    expect(last(await say(GARAGE, c.id, `status of ${f.claimNo}`)).text).toContain(`surveyor visit on ${day}`);
    const own = (await claims(policy.id))[0].claimNo; expect(last(await talk(GARAGE, 'partner_desk', `Surveyor for ${own} on ${day}`)).text).toMatch(/cannot find/);
  });
  it('HR has no access to a hospital’s desk', async () => { await w.post(HR, '/v1/conversations', { agent: 'partner_desk', message: 'hi' }, 403); });
});
