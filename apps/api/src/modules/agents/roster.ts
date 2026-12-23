import type { Role } from '@rokkhok/shared';

/**
 * The 15 AI workers of the plan. Agents of releases R1 and R2 can run; the rest show on the board as planned.
 * `level` is what the agent may do today, `maxLevel` the most it may ever earn: 0 watch, 1 draft,
 * 2 act with a person's approval, 3 act alone inside a money limit.
 */
export interface AgentSpec {
  code: string; name: string; nameBn: string; department: 'Customer' | 'Operations' | 'Finance' | 'Control'; job: string; release: string;
  level: 0 | 1 | 2 | 3; maxLevel: 0 | 1 | 2 | 3; limitPaisa: number; tools: string[]; promptVersion?: string; supervisorRole: Role; dailyBudgetMicroUsd: number;
}
const planned = (code: string, name: string, nameBn: string, department: AgentSpec['department'], release: string, maxLevel: AgentSpec['maxLevel'], supervisorRole: Role, job: string): AgentSpec =>
  ({ code, name, nameBn, department, job, release, level: 0, maxLevel, limitPaisa: 0, tools: [], supervisorRole, dailyBudgetMicroUsd: 0 });

export const AGENT_ROSTER: AgentSpec[] = [
  { code: 'adviser', name: 'Adviser', nameBn: 'পরামর্শদাতা', department: 'Customer', job: 'Understands needs, quotes from the live catalogue only, explains exclusions', release: 'R2', level: 3, maxLevel: 3, limitPaisa: 0, tools: ['quote_catalogue', 'explain_cover', 'assess_cover'], promptVersion: 'turn-v1', supervisorRole: 'PRODUCT_MANAGER', dailyBudgetMicroUsd: 10_000_000 },
  { code: 'policy_explainer', name: 'Policy explainer', nameBn: 'পলিসি ব্যাখ্যাকারী', department: 'Customer', job: 'Answers "am I covered if…?" from the rules engine and shows the clause', release: 'R1', level: 3, maxLevel: 3, limitPaisa: 0, tools: ['assess_cover'], promptVersion: 'question-v1', supervisorRole: 'CLAIMS_MANAGER', dailyBudgetMicroUsd: 5_000_000 },
  planned('voice_guide', 'Voice guide', 'ভয়েস গাইড', 'Customer', 'R4', 3, 'CLAIMS_MANAGER', 'Runs the same journeys by phone and voice message in Bangla'),
  { code: 'claim_concierge', name: 'Claim concierge', nameBn: 'দাবি সহায়ক', department: 'Customer', job: 'Opens the claim, asks only for what is missing, keeps the customer informed', release: 'R2', level: 3, maxLevel: 3, limitPaisa: 500_000_00, tools: ['read_my_claims', 'open_claim', 'open_admission_claim'], promptVersion: 'turn-v1', supervisorRole: 'CLAIMS_MANAGER', dailyBudgetMicroUsd: 10_000_000 },
  planned('retention', 'Renewal and retention', 'নবায়ন সহায়ক', 'Customer', 'R5', 2, 'PRODUCT_MANAGER', 'Finds policies at risk and picks the right time and message'),
  { code: 'document_reader', name: 'Document reader', nameBn: 'নথি পাঠক', department: 'Operations', job: 'Turns a hospital bill into claim lines with a confidence for each; a person confirms', release: 'R1', level: 2, maxLevel: 3, limitPaisa: 500_000_00, tools: ['draft_claim_lines', 'flag_claim_for_review'], promptVersion: 'bill-v1', supervisorRole: 'CLAIMS_MANAGER', dailyBudgetMicroUsd: 10_000_000 },
  planned('underwriting_assistant', 'Underwriting assistant', 'আন্ডাররাইটিং সহকারী', 'Operations', 'R5', 2, 'HEAD_OF_UNDERWRITING', 'Builds the risk file and recommends accept, load or refer'),
  { code: 'claims_examiner', name: 'Claims examiner', nameBn: 'দাবি পরীক্ষক', department: 'Operations', job: 'Checks a hospital bill against the cover and the agreed prices, drafts the assessment and letter', release: 'R2', level: 2, maxLevel: 2, limitPaisa: 200_000_00, tools: ['draft_assessment', 'draft_letter', 'apply_price_cuts'], promptVersion: 'prices-v1', supervisorRole: 'CLAIMS_MANAGER', dailyBudgetMicroUsd: 10_000_000 },
  planned('fraud_investigator', 'Fraud investigator', 'জালিয়াতি তদন্তকারী', 'Operations', 'R5', 1, 'CLAIMS_MANAGER', 'Links people, bills, photos and accounts; writes the case'),
  { code: 'partner_desk', name: 'Partner desk', nameBn: 'পার্টনার ডেস্ক', department: 'Operations', job: 'Answers hospital and garage questions about their own cases and proposes surveyor visits', release: 'R2', level: 2, maxLevel: 2, limitPaisa: 0, tools: ['read_partner_cases', 'read_agreed_prices', 'schedule_survey_visit'], promptVersion: 'turn-v1', supervisorRole: 'CLAIMS_MANAGER', dailyBudgetMicroUsd: 5_000_000 },
  planned('close_accountant', 'Reconciliation and close', 'হিসাব মিলানো', 'Finance', 'R3', 2, 'FINANCE_CHECKER', 'Matches payments, explains breaks, prepares month-end'),
  planned('reserving_analyst', 'Reserving and reinsurance analyst', 'রিজার্ভ ও পুনর্বিমা বিশ্লেষক', 'Finance', 'R3', 1, 'FINANCE_CHECKER', 'Suggests case reserves, prepares cession statements and recoveries'),
  planned('product_designer', 'Product designer', 'পণ্য ডিজাইনার', 'Control', 'R3', 1, 'PRODUCT_MANAGER', 'Turns a plain idea into a draft product, test cases and wording'),
  planned('compliance_watcher', 'Compliance watcher', 'কমপ্লায়েন্স পর্যবেক্ষক', 'Control', 'R3', 1, 'COMPLIANCE', 'Checks limits, licences, SLAs and filings; drafts regulator returns'),
  planned('challenger', 'Challenger', 'চ্যালেঞ্জার', 'Control', 'R3', 0, 'COMPLIANCE', 'Re-checks a sample of the other agents’ work and tries to break it'),
];
