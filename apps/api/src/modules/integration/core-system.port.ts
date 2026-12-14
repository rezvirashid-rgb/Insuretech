export interface LegacyPolicyPayload { externalRef: string; productCode: string; holderName: string; premium: number; sumAssured: number | null; startDate: string; endDate: string }
export interface LegacyClaimPayload { externalRef: string; policyNo: string; kind: string; amount: number; lossDate: string }
export interface LegacyPolicy { policyNo: string; premium: number; status: string }

/** Port to an insurer's own policy-administration system (ADR-007). Rokkhok runs the journeys; the legacy core stays the record. */
export abstract class CoreSystemPort {
  abstract issuePolicy(p: LegacyPolicyPayload, idempotencyKey: string): Promise<{ legacyRef: string }>;
  abstract intimateClaim(c: LegacyClaimPayload, idempotencyKey: string): Promise<{ legacyRef: string }>;
  abstract getPolicy(legacyRef: string): Promise<LegacyPolicy>;
}
