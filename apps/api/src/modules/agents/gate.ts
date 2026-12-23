/** Pure limit check (ADR-014). Runs before every model call and before every tool call; the reason is stored. */
export interface AgentCard { status: string; level: number; limitPaisa: number; tools: string[]; licenceExpiresAt: Date | null; dailyBudgetMicroUsd: number }
export type BlockReason = 'NOT_ACTIVE' | 'SUSPENDED' | 'LICENCE_EXPIRED' | 'BUDGET_SPENT' | 'TOOL_NOT_ALLOWED' | 'LEVEL_TOO_LOW' | 'OVER_LIMIT';
export interface ToolRule { name: string; effect: 'READ' | 'DRAFT' | 'ACT'; minLevel: number }
export type Verdict = { allow: true; mode: 'EXECUTE' | 'DRAFT' | 'APPROVAL' } | { allow: false; reason: BlockReason };

/** Things no agent may do at any level. The registry refuses to hold them, so there is nothing to call. */
export const NEVER = ['reject_claim', 'cancel_policy', 'release_payment', 'instruct_payment', 'approve_claim', 'post_ledger', 'change_rule', 'change_limit', 'change_level', 'resume_agent', 'send_letter', 'close_month', 'post_journal', 'change_reserve', 'settle_reinsurer', 'publish_product', 'sign_return', 'file_return'] as const;

export function mayRun(a: AgentCard, spentMicroUsd: number, now: Date): BlockReason | null {
  if (a.status === 'SUSPENDED') return 'SUSPENDED';
  if (a.status !== 'ACTIVE') return 'NOT_ACTIVE';
  if (a.licenceExpiresAt && a.licenceExpiresAt <= now) return 'LICENCE_EXPIRED';
  if (spentMicroUsd >= a.dailyBudgetMicroUsd) return 'BUDGET_SPENT';
  return null;
}
export function mayUse(a: AgentCard, tool: ToolRule | undefined, amountPaisa: number, now: Date): Verdict {
  const stop = mayRun(a, -1, now); // the money for this run is already spent; the budget only guards new calls
  if (stop) return { allow: false, reason: stop };
  if (!tool || !a.tools.includes(tool.name) || (NEVER as readonly string[]).includes(tool.name)) return { allow: false, reason: 'TOOL_NOT_ALLOWED' };
  if (a.level < tool.minLevel) return { allow: false, reason: 'LEVEL_TOO_LOW' };
  if (amountPaisa > a.limitPaisa) return { allow: false, reason: 'OVER_LIMIT' };
  if (tool.effect === 'READ') return { allow: true, mode: 'EXECUTE' };
  if (tool.effect === 'DRAFT') return { allow: true, mode: 'DRAFT' };
  return { allow: true, mode: a.level >= 3 ? 'EXECUTE' : 'APPROVAL' };
}
