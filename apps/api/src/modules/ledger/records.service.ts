import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Tx } from '../../platform/prisma/prisma.service';

export type DecisionKind = 'UNDERWRITING' | 'POLICY_ISSUE' | 'POLICY_CHANGE' | 'POLICY_CANCELLATION' | 'POLICY_LAPSE' | 'CLAIM_RESERVE' | 'AUTHORITY_CHANGE' | 'PREAUTH' | 'CLAIM_APPROVAL' | 'CLAIM_REJECTION' | 'CLAIM_INVESTIGATION' | 'PAYMENT_RELEASE' | 'AGENT_ACTION' | 'AGENT_LICENCE'
  | 'MONTH_CLOSE' | 'JOURNAL' | 'SETTING_CHANGE' | 'BANK_MATCH' | 'RETURN_SIGNED' | 'RETURN_FILED';
export type DecisionActor =
  | { type: 'PERSON'; userId: string; authority?: string }
  | { type: 'RULE'; ruleRef: string }
  | { type: 'AGENT'; agentCode: string; runId: string };
export interface DecisionInput {
  tenantId: string; kind: DecisionKind; subjectType: string; subjectId: string; outcome: string; by: DecisionActor; at: Date;
  amountPaisa?: number; limitPaisa?: number | null; reason?: string; evidenceIds?: string[]; agentCode?: string; agentRunId?: string; ruleRef?: string;
}
export interface EvidenceInput {
  tenantId: string; subjectType: string; subjectId: string; kind: 'BILL' | 'PHOTO' | 'DOCUMENT' | 'SURVEY' | 'ESTIMATE' | 'AI_READING'; source: string;
  sha256?: string; capturedAt?: string | Date; lat?: number; lng?: number; detail?: unknown; userId?: string;
}

/** Decisions and evidence (ADR-013). One table for people, rules and agents, so authority is checked the same way. */
@Injectable()
export class RecordsService {
  async decide(tx: Tx, d: DecisionInput) {
    const by = d.by;
    return tx.decision.create({
      data: {
        tenantId: d.tenantId, kind: d.kind, subjectType: d.subjectType, subjectId: d.subjectId, outcome: d.outcome, actorType: by.type,
        actorUserId: by.type === 'PERSON' ? by.userId : null, authority: by.type === 'PERSON' ? by.authority : null, ruleRef: by.type === 'RULE' ? by.ruleRef : d.ruleRef,
        agentCode: by.type === 'AGENT' ? by.agentCode : d.agentCode, agentRunId: by.type === 'AGENT' ? by.runId : d.agentRunId,
        amountPaisa: d.amountPaisa === undefined ? null : BigInt(d.amountPaisa), limitPaisa: d.limitPaisa === undefined || d.limitPaisa === null ? null : BigInt(d.limitPaisa),
        reason: d.reason, evidenceIds: d.evidenceIds ?? [], decidedAt: d.at,
      },
    });
  }

  async addEvidence(tx: Tx, items: EvidenceInput[]) {
    if (!items.length) return;
    await tx.evidence.createMany({
      data: items.map((e) => ({
        tenantId: e.tenantId, subjectType: e.subjectType, subjectId: e.subjectId, kind: e.kind, source: e.source, sha256: e.sha256, capturedAt: validDate(e.capturedAt),
        lat: e.lat, lng: e.lng, detail: (e.detail ?? {}) as Prisma.InputJsonValue, createdByUserId: e.userId,
      })),
    });
  }

  /** Ids of everything on file for a subject: attached to the decision, so it can be re-read years later. */
  async evidenceIds(tx: Tx, subjectType: string, subjectId: string): Promise<string[]> {
    return (await tx.evidence.findMany({ where: { subjectType, subjectId }, select: { id: true }, orderBy: { createdAt: 'asc' } })).map((e) => e.id);
  }

  async forSubject(tx: Tx, subjectId: string) {
    const decisions = await tx.decision.findMany({ where: { subjectId }, orderBy: { createdAt: 'asc' } });
    const evidence = await tx.evidence.findMany({ where: { subjectId }, orderBy: { createdAt: 'asc' } });
    return { decisions: decisions.map((d) => ({ ...d, amountPaisa: d.amountPaisa === null ? null : Number(d.amountPaisa), limitPaisa: d.limitPaisa === null ? null : Number(d.limitPaisa) })), evidence };
  }
}
const validDate = (v?: string | Date) => { if (!v) return null; const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d; };
