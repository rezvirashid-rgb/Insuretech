import { PrismaClient } from '@prisma/client';
import { seedDemo } from './seed';

/** Everything except the append-only audit log (which the database refuses to truncate). Also used by the test setup. */
export const RESET_TABLES =
  'tenant, hazard_reading, mock_hazard, climate_cover, climate_event, climate_payment, climate_stop, climate_help, climate_ask, customer_area, phone_call, reward_claim, wallet, payout, payout_try, mock_transfer, dated_setting, accounting_period, journal_request, bank_statement, bank_line, bank_match, night_run, ri_cession, reinsurer_statement, regulator_return, product_replay, simulation, compliance_finding, challenge, obligation, endorsement, claim_reserve, authority_matrix, capture, admission, conversation, conversation_message, letter, tariff_item, legacy_sync, api_client, webhook_delivery, intermediary, commission_rule, commission_accrual, renewal_notice, survey_assignment, garage_estimate, fraud_signal, complaint, pre_auth, claim, claim_line, claim_event, approval_task, disbursement, policy, nominee, group_member, payment, receipt, kyc_record, consent, policy_version, ledger_line, ledger_entry, ledger_account, decision, evidence, book_fingerprint, agent, agent_run, agent_action, product, product_version, product_test_case, quote, organization, app_user, membership, otp_challenge, refresh_token, party, policyholder_link, outbox_event, idempotency_key, business_clock, sms_message';

/** Wipes the synthetic world and seeds it again. Uses the owner connection; DEMO_MODE only. */
export async function resetWorld(ownerUrl: string): Promise<{ ms: number }> {
  const t0 = Date.now();
  const prisma = new PrismaClient({ datasourceUrl: ownerUrl });
  try {
    await prisma.$executeRawUnsafe(`TRUNCATE ${RESET_TABLES} CASCADE`);
    await seedDemo(prisma);
  } finally { await prisma.$disconnect(); }
  return { ms: Date.now() - t0 };
}
