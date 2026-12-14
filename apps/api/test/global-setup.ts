import { PrismaClient } from '@prisma/client';
import { seedDemo } from '../prisma/seed';

/** Resets everything except the append-only audit log, then seeds the synthetic demo world. */
export default async function setup() {
  const prisma = new PrismaClient({ datasourceUrl: 'postgresql://rokkhok:rokkhok@localhost:5432/rokkhok_test' });
  try {
    await prisma.$executeRawUnsafe(
      'TRUNCATE tenant, legacy_sync, api_client, webhook_delivery, intermediary, commission_rule, commission_accrual, renewal_notice, survey_assignment, garage_estimate, fraud_signal, complaint, pre_auth, claim, claim_line, claim_event, approval_task, disbursement, policy, nominee, group_member, payment, receipt, kyc_record, consent, ai_decision_log, product, product_version, product_test_case, quote, organization, app_user, membership, otp_challenge, refresh_token, party, policyholder_link, outbox_event, idempotency_key, business_clock, sms_message CASCADE',
    );
    await seedDemo(prisma);
  } finally { await prisma.$disconnect(); }
}
