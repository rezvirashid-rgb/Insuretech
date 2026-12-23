import { ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import type { Role } from '@rokkhok/shared';
import type { SmsMessageInput } from '../../adapters/sms/sms.port';
import type { AuthContext } from '../../platform/http/auth-context';
import type { Tx } from '../../platform/prisma/prisma.service';
import { BankService } from '../finance/bank.service';
import { ClaimsService } from '../claims/claims.service';
import { MotorLifeService } from '../claims/motor-life.service';
import { tellPolicyholder } from './conversations/store';
import { NEVER, type ToolRule } from './gate';

export interface ToolContext { tenantId: string; subjectId: string; now: Date; actionId: string; runId: string; cid: string; approvedBy?: string }
export interface ToolOutcome { result: Record<string, unknown>; sms?: SmsMessageInput[] }
export interface Tool extends ToolRule { description: string; approverRoles: Role[]; run?: (tx: Tx, input: any, c: ToolContext) => Promise<ToolOutcome> }
/** The person an action is done for. Kept in the action, so an approval days later still runs with that person's rights and no more. */
export interface OnBehalf { userId: string; orgId: string; orgType: string }
const asUser = (o: OnBehalf): AuthContext => ({ ...o, membershipId: '', tenantId: null, roles: [], scope: {} });
export type OpenClaimInput = { for: OnBehalf; kind: 'HEALTH' | 'MOTOR'; policyId: string; what: string; lossDate: string; hospital?: string; amountPaisa?: number };
const CLAIMS: Role[] = ['CLAIMS_OFFICER', 'CLAIMS_MANAGER'];

/** Every tool an agent could hold. Anything on the NEVER list cannot be registered at all. */
@Injectable()
export class ToolRegistry {
  private readonly tools = new Map<string, Tool>();
  constructor(@Optional() private readonly claims?: ClaimsService, @Optional() private readonly motor?: MotorLifeService, @Optional() private readonly bank?: BankService) {
    const read = (name: string, description: string) => this.register({ name, effect: 'READ', minLevel: 0, approverRoles: [], description });
    const draft = (name: string, description: string) => this.register({ name, effect: 'DRAFT', minLevel: 1, approverRoles: [], description });
    read('assess_cover', 'Ask the rules engine what the policy would pay');
    read('quote_catalogue', 'Get prices from the live catalogue');
    read('explain_cover', 'Read covers, limits and exclusions of a quoted product');
    read('read_my_claims', 'Read the claims of the customer in this conversation');
    read('read_partner_cases', 'Read the cases of the partner in this conversation');
    read('read_agreed_prices', 'Read the prices agreed with this hospital');
    draft('draft_claim_lines', 'Propose claim lines for a person to confirm');
    draft('draft_assessment', 'Compare a bill with the cover and the agreed prices, for a person to use');
    draft('draft_letter', 'Prepare a letter that only a person can send');
    draft('draft_note', 'Draft a note or letter; our code puts in every figure and a person signs it');
    draft('suggest_reserve', 'Suggest what an open claim may cost. A claims manager sets the reserve');
    draft('draft_product', 'Prepare a draft product with tests and a replay. It cannot be submitted or published by an agent');
    draft('list_duties', 'List the duties in a circular, each with the sentence it comes from');
    read('repeat_work', 'Do another agent’s work again without seeing the answer');
    this.register({
      name: 'match_bank_line', effect: 'ACT', minLevel: 2, approverRoles: ['FINANCE_MAKER', 'FINANCE_CHECKER'], description: 'Say which payments an unclear bank line belongs to. Always approved by a person',
      run: async (tx, i: { entryIds: string[]; evidence: string[] }, c) => {
        if (!c.approvedBy) throw new ConflictException('A bank match needs a person');
        const m = await this.bank!.matchIn(tx, { tenantId: c.tenantId, userId: c.approvedBy, now: c.now, cid: c.cid }, c.subjectId, i.entryIds, `Proposed by the close agent because the bank text says “${i.evidence.join('”, “')}”`, c.runId);
        return { result: { bankLineId: m.id, entries: m.entries } };
      },
    });
    this.register({
      name: 'flag_claim_for_review', effect: 'ACT', minLevel: 2, approverRoles: CLAIMS, description: 'Add a review signal to a claim. It slows nothing down by itself and can be dismissed',
      run: async (tx, input: { code: string; message: string }, c) => {
        const s = await tx.fraudSignal.create({ data: { tenantId: c.tenantId, claimId: c.subjectId, code: `AI_${input.code}`.slice(0, 60), severity: 'MEDIUM', explanation: `Document reader: ${input.message}`, detail: { agentActionId: c.actionId } } });
        await tx.claimEvent.create({ data: { tenantId: c.tenantId, claimId: c.subjectId, status: 'REVIEW_FLAG_ADDED', at: c.now, actorUserId: c.approvedBy, note: input.message } });
        return { result: { signalId: s.id } };
      },
    });
    this.register({
      name: 'open_claim', effect: 'ACT', minLevel: 2, approverRoles: CLAIMS, description: 'Open a claim the customer has just confirmed. The rules assess it and people decide it',
      run: async (tx, i: OpenClaimInput, c) => {
        const a = asUser(i.for);
        const claim = i.kind === 'MOTOR'
          ? await this.motor!.reportLoss(tx, a, c.cid, { policyId: i.policyId, lossDate: i.lossDate, description: i.what, photos: [] }, c.now)
          : await this.claims!.reimburse(tx, a, c.cid, { policyId: i.policyId, hospitalName: i.hospital!, diagnosis: i.what, admissionDate: i.lossDate, lines: [{ benefit: 'HOSPITALISATION', description: 'Hospital bill, total given by the customer', amountPaisa: i.amountPaisa! }], statedTotalPaisa: i.amountPaisa }, c.now);
        return { result: { claimId: claim.id, claimNo: claim.claimNo, eligiblePaisa: Number(claim.eligiblePaisa) } };
      },
    });
    this.register({
      name: 'open_admission_claim', effect: 'ACT', minLevel: 2, approverRoles: CLAIMS, description: 'Open an empty claim for a hospital stay and ask the customer if it is them',
      run: async (tx, i: { admissionId: string; for: OnBehalf }, c) => {
        // Taken with a lock, so a member of staff and the agent cannot both open it.
        await tx.$queryRaw`SELECT id FROM admission WHERE id = ${i.admissionId}::uuid FOR UPDATE`;
        const adm = await tx.admission.findUnique({ where: { id: i.admissionId } });
        if (!adm) throw new NotFoundException('Admission not found');
        if (adm.claimId || adm.status !== 'WAITING_PERSON') throw new ConflictException('This admission has already been handled');
        const claim = await this.claims!.openForAdmission(tx, asUser(i.for), c.cid, adm, c.now);
        return { result: { claimId: claim.id, claimNo: claim.claimNo }, sms: await tellPolicyholder(tx, adm, claim, { runId: c.runId }) };
      },
    });
    this.register({
      name: 'apply_price_cuts', effect: 'ACT', minLevel: 2, approverRoles: CLAIMS, description: 'Lower bill lines to the prices agreed with the hospital. Always approved by a person',
      run: async (tx, i: { cuts: { lineId: string; eligiblePaisa: number }[] }, c) => {
        if (!c.approvedBy) throw new ConflictException('A price cut needs a person');
        return { result: await this.claims!.applyPriceCuts(tx, c.subjectId, i.cuts, c.approvedBy, c.now, c.cid) };
      },
    });
    this.register({
      name: 'schedule_survey_visit', effect: 'ACT', minLevel: 2, approverRoles: CLAIMS, description: 'Set the date of a surveyor visit for a motor claim',
      run: async (tx, i: { visitDate: string }, c) => {
        const at = new Date(`${i.visitDate}T04:00:00Z`); // 10:00 in Dhaka
        if (at < c.now) throw new ConflictException('That date has passed');
        const n = await tx.surveyAssignment.updateMany({ where: { claimId: c.subjectId, status: 'ASSIGNED' }, data: { visitAt: at } });
        if (!n.count) throw new ConflictException('Assign a surveyor to this claim first');
        await tx.claimEvent.create({ data: { tenantId: c.tenantId, claimId: c.subjectId, status: 'SURVEY_VISIT_SET', at: c.now, actorUserId: c.approvedBy, note: i.visitDate } });
        return { result: { visitAt: at.toISOString() } };
      },
    });
  }
  register(t: Tool) {
    if ((NEVER as readonly string[]).includes(t.name)) throw new Error(`Tool ${t.name} is on the never-list and cannot be given to an agent`);
    this.tools.set(t.name, t);
  }
  get(name: string) { return this.tools.get(name); }
  names() { return [...this.tools.keys()]; }
}
