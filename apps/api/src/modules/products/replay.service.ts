import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { replay, validateDefinition, type History, type PastPolicy, type ProductDefinition, type ReplayReport } from '@rokkhok/product-schemas';
import { AuditService, canonical } from '../../platform/audit/audit.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { versionAt } from '@rokkhok/kernel';

export const definitionHash = (d: unknown) => createHash('sha256').update(canonical(d)).digest('hex');
/** Enough for years of a small insurer; the newest count. The report says how many were used. */
const MAX = 5000;

/** Runs a draft over our own past quotes, customers and claims before it may go live (ADR-021). Reads only. */
@Injectable()
export class ReplayService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  async run(a: AuthContext, cid: string, versionId: string) {
    const tenantId = a.tenantId!;
    const { draft, base, history } = await this.prisma.withTenant(tenantId, async (tx) => {
      const draft = await tx.productVersion.findUnique({ where: { id: versionId } });
      if (!draft) throw new NotFoundException('Product version not found');
      const base = await this.baseOf(tx, draft);
      return { draft, base, history: base ? await this.history(tx, base.productId) : { quotes: [], policies: [] } };
    });
    // The calculation happens outside the transaction, so a long replay never holds the database.
    const after = this.valid(draft.definition), before = base ? this.valid(base.definition) : after;
    const report: ReplayReport = replay(before, after, history);
    return this.prisma.withTenant(tenantId, async (tx) => {
      const r = await tx.productReplay.create({ data: { tenantId, productVersionId: versionId, liveVersionId: base?.id ?? null, definitionHash: definitionHash(draft.definition), report: report as unknown as Prisma.InputJsonValue, createdByUserId: a.userId } });
      await this.audit.record(tx, { tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action: 'product.replayed', entityType: 'product_version', entityId: versionId, after: { replayId: r.id, policies: report.policies, claims: report.claims, premiumChangeBps: report.premium.changeBps }, correlationId: cid });
      return this.view(r, base);
    });
  }

  async list(tenantId: string, versionId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const v = await tx.productVersion.findUnique({ where: { id: versionId } });
      if (!v) throw new NotFoundException('Product version not found');
      const rows = await tx.productReplay.findMany({ where: { productVersionId: versionId }, orderBy: { createdAt: 'desc' }, take: 10 }), base = await this.baseOf(tx, v), hash = definitionHash(v.definition);
      return rows.map((r) => ({ ...this.view(r, null), current: r.definitionHash === hash && r.liveVersionId === (base?.id ?? null) }));
    });
  }

  /** Publishing needs the replay of exactly these rules against exactly what customers can buy today. */
  async mustMatch(tx: Tx, v: { id: string; productId: string; baseVersionId: string | null; definition: unknown }, replayId?: string) {
    const r = replayId ? await tx.productReplay.findUnique({ where: { id: replayId } }) : null;
    if (!r || r.productVersionId !== v.id) throw new UnprocessableEntityException('Run the replay of this version and read it before publishing');
    if (r.definitionHash !== definitionHash(v.definition)) throw new UnprocessableEntityException('The rules changed after this replay; run it again');
    if (r.liveVersionId !== ((await this.baseOf(tx, v))?.id ?? null)) throw new UnprocessableEntityException('Another version went live after this replay; run it again');
    return r;
  }

  /** What customers have today: the live version of this product, or for a new product the version it was copied from. */
  private async baseOf(tx: Tx, v: { id: string; productId: string; baseVersionId: string | null }) {
    const live = await tx.productVersion.findFirst({ where: { productId: v.productId, status: { in: ['LIVE', 'SUSPENDED'] }, id: { not: v.id } }, orderBy: { versionNo: 'desc' } });
    return live ?? (v.baseVersionId ? tx.productVersion.findUnique({ where: { id: v.baseVersionId } }) : null);
  }

  private async history(tx: Tx, productId: string): Promise<History> {
    const ids = (await tx.productVersion.findMany({ where: { productId }, select: { id: true } })).map((v) => v.id);
    const asked = await tx.quote.findMany({ where: { productVersionId: { in: ids } }, orderBy: { createdAt: 'desc' }, take: MAX, select: { input: true } });
    const policies = await tx.policy.findMany({ where: { productVersionId: { in: ids }, startsAt: { not: null }, endsAt: { not: null } }, orderBy: { createdAt: 'desc' }, take: MAX });
    const pid = policies.map((p) => p.id);
    const claims = await tx.claim.findMany({ where: { policyId: { in: pid }, status: { notIn: ['REJECTED', 'WITHDRAWN'] }, lines: { some: {} } }, include: { lines: true }, orderBy: [{ lossDate: 'asc' }, { createdAt: 'asc' }] });
    const versions = await tx.policyVersion.findMany({ where: { policyId: { in: [...new Set(claims.map((c) => c.policyId))] } } }), members = await tx.groupMember.findMany({ where: { policyId: { in: pid }, joinedAt: { not: null } }, select: { id: true, joinedAt: true } });
    const group = <T, K>(rows: T[], of: (r: T) => K) => { const m = new Map<K, T[]>(); for (const r of rows) m.get(of(r))?.push(r) ?? m.set(of(r), [r]); return m; };
    const byClaim = group(claims, (c) => c.policyId), byVersion = group(versions, (v) => v.policyId), joined = new Map(members.map((m) => [m.id, m.joinedAt!]));
    // The same question asked ten times by one visitor is one opinion, not ten.
    const quotes = [...new Map(asked.map((q) => [canonical(q.input), q.input as Record<string, unknown>])).values()];
    return {
      quotes, policies: policies.map((p): PastPolicy => ({
        ref: p.number ?? p.id, input: p.input as Record<string, unknown>,
        claims: (byClaim.get(p.id) ?? []).map((c) => {
          const then = versionAt(byVersion.get(p.id) ?? [], c.lossDate, c.createdAt), own = c.memberId ? joined.get(c.memberId) : undefined;
          return {
            ref: c.claimNo, member: c.memberId, lossDate: c.lossDate, startsAt: own && own > p.startsAt! ? own : p.startsAt!, endsAt: p.endsAt!, input: (then?.snapshot as { input?: Record<string, unknown> } | undefined)?.input ?? (p.input as Record<string, unknown>),
            lines: c.lines.map((l) => ({ benefit: l.benefit, description: l.description, amountPaisa: Number(l.claimedPaisa) })), assessedPaisa: c.lines.reduce((s, l) => s + Number(l.eligiblePaisa), 0),
          };
        }),
      })),
    };
  }
  private valid(raw: unknown): ProductDefinition { const r = validateDefinition(raw); if (!r.ok) throw new UnprocessableEntityException({ message: 'Invalid product definition', issues: r.issues }); return r.definition; }
  private view(r: { id: string; createdAt: Date; definitionHash: string; liveVersionId: string | null; report: unknown }, base: { id: string; versionNo: number } | null) { return { id: r.id, createdAt: r.createdAt, definitionHash: r.definitionHash, liveVersionId: r.liveVersionId, comparedWith: base ? base.versionNo : null, report: r.report as ReplayReport }; }
}
