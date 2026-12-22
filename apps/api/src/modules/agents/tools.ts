import { Injectable } from '@nestjs/common';
import type { Role } from '@rokkhok/shared';
import type { Tx } from '../../platform/prisma/prisma.service';
import { NEVER, type ToolRule } from './gate';

export interface ToolContext { tenantId: string; subjectId: string; now: Date; actionId: string; approvedBy?: string }
export interface Tool extends ToolRule { description: string; approverRoles: Role[]; run?: (tx: Tx, input: any, c: ToolContext) => Promise<unknown> }

/** Every tool an agent could hold. Anything on the NEVER list cannot be registered at all. */
@Injectable()
export class ToolRegistry {
  private readonly tools = new Map<string, Tool>();
  constructor() {
    this.register({ name: 'assess_cover', effect: 'READ', minLevel: 0, approverRoles: [], description: 'Ask the rules engine what the policy would pay' });
    this.register({ name: 'draft_claim_lines', effect: 'DRAFT', minLevel: 1, approverRoles: [], description: 'Propose claim lines for a person to confirm' });
    this.register({
      name: 'flag_claim_for_review', effect: 'ACT', minLevel: 2, approverRoles: ['CLAIMS_OFFICER', 'CLAIMS_MANAGER'], description: 'Add a review signal to a claim. It slows nothing down by itself and can be dismissed',
      run: async (tx, input: { code: string; message: string }, c) => {
        const s = await tx.fraudSignal.create({ data: { tenantId: c.tenantId, claimId: c.subjectId, code: `AI_${input.code}`.slice(0, 60), severity: 'MEDIUM', explanation: `Document reader: ${input.message}`, detail: { agentActionId: c.actionId } } });
        await tx.claimEvent.create({ data: { tenantId: c.tenantId, claimId: c.subjectId, status: 'REVIEW_FLAG_ADDED', at: c.now, actorUserId: c.approvedBy, note: input.message } });
        return { signalId: s.id };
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
