import { Prisma, type Admission, type Claim, type Conversation, type ConversationMessage } from '@prisma/client';
import type { SmsMessageInput } from '../../../adapters/sms/sms.port';
import type { Tx } from '../../../platform/prisma/prisma.service';
import { dhakaDate } from '../../billing/helpers';

export type Author = { author: 'USER' | 'PERSON'; authorUserId: string } | { author: 'AGENT'; runId: string };
/** Adds one message. The row lock keeps the order right when a person and the agent answer at the same moment. */
export async function append(tx: Tx, c: Pick<Conversation, 'id' | 'tenantId'>, by: Author, text: string, data: object = {}): Promise<ConversationMessage> {
  await tx.$queryRaw`SELECT id FROM conversation WHERE id = ${c.id}::uuid FOR UPDATE`;
  const last = await tx.conversationMessage.findFirst({ where: { conversationId: c.id }, orderBy: { seq: 'desc' }, select: { seq: true } });
  return tx.conversationMessage.create({ data: { tenantId: c.tenantId, conversationId: c.id, seq: (last?.seq ?? 0) + 1, text, data: data as Prisma.InputJsonValue, ...by } });
}

/** "Are you in hospital?" in the customer's claim conversation, plus a text message. Employees of a group are confirmed by the hospital instead. */
export async function tellPolicyholder(tx: Tx, adm: Admission, claim: Claim, by: { runId: string } | { userId: string }): Promise<SmsMessageInput[]> {
  if (adm.memberId) return [];
  const policy = await tx.policy.findUniqueOrThrow({ where: { id: adm.policyId } });
  const party = policy.partyId ? await tx.party.findUnique({ where: { id: policy.partyId }, include: { user: true } }) : null;
  if (!party?.user) return [];
  const hospital = await tx.organization.findUnique({ where: { id: adm.hospitalOrgId }, select: { name: true } });
  const member = await tx.membership.findFirst({ where: { userId: party.user.id }, select: { organizationId: true } });
  const open = await tx.conversation.findFirst({ where: { tenantId: claim.tenantId, userId: party.user.id, agentCode: 'claim_concierge' }, orderBy: { updatedAt: 'desc' } });
  const conv = open ?? (member && (await tx.conversation.create({ data: { tenantId: claim.tenantId, agentCode: 'claim_concierge', userId: party.user.id, orgId: member.organizationId, subjectType: 'claim', subjectId: claim.id } })));
  const who = hospital?.name ?? 'A hospital', day = dhakaDate(adm.admittedAt);
  if (conv) await append(tx, conv, 'runId' in by ? { author: 'AGENT', runId: by.runId } : { author: 'PERSON', authorUserId: by.userId },
    `${who} told us that ${adm.memberName} was admitted on ${day}. We have opened claim ${claim.claimNo} for you, so there is no form to fill in. Is this you?\n${who} জানিয়েছে যে ${adm.memberName} ${day} তারিখে ভর্তি হয়েছেন। আপনার জন্য দাবি ${claim.claimNo} খোলা হয়েছে, কোনো ফর্ম লাগবে না। এটি কি আপনি?`,
    { card: 'CONFIRM_STAY', claimId: claim.id, claimNo: claim.claimNo });
  return party.user.mobile ? [{ to: party.user.mobile, kind: 'STAY_CONFIRM', body: `Rokkhok: ${who} reports your admission. Claim ${claim.claimNo} is open. Please tell us in the app if this is you. / এটি আপনি কিনা অ্যাপে জানান।` }] : [];
}
