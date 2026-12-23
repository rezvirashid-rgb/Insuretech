import { ConflictException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import { forbiddenTopic, validateDefinition, type ProductDefinition } from '@rokkhok/product-schemas';
import type { AuthContext } from '../../platform/http/auth-context';
import { ClockService } from '../../platform/clock/clock.service';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { ProductsService } from '../products/products.service';
import { ReplayService } from '../products/replay.service';
import { AgentRuntime } from './runtime.service';
import { buildDraft, ideaRequest, verifyIdea } from './skills/idea';

const AGENT = 'product_designer';

/** Agent 13. Turns an idea into a draft that a product manager owns. It has no way to submit, approve or publish. */
@Injectable()
export class DesignerService {
  constructor(private readonly prisma: PrismaService, private readonly runtime: AgentRuntime, private readonly clock: ClockService, private readonly products: ProductsService, private readonly replays: ReplayService) {}

  async draft(a: AuthContext, cid: string, idea: string) {
    const tenantId = a.tenantId!, now = await this.clock.now(tenantId), topic = forbiddenTopic([idea]);
    if (topic) throw new UnprocessableEntityException({ message: `We do not build products around ${topic}`, reason: 'RED_LINE' });
    const live = await this.prisma.withTenant(tenantId, async (tx) => (await tx.productVersion.findMany({ where: { status: 'LIVE' }, orderBy: { versionNo: 'desc' } })).flatMap((v) => { const r = validateDefinition(v.definition); return r.ok ? [{ id: v.id, definition: r.definition as ProductDefinition }] : []; }));
    if (!live.length) throw new ConflictException('There is no live product to start from');
    const defs = live.map((l) => l.definition), subject = { type: 'tenant', id: tenantId };
    const { runId, value: read } = await this.runtime.think({ agentCode: AGENT, tenantId, userId: a.userId, subject, cid }, ideaRequest(idea, defs), (f) => { const v = verifyIdea(f, idea, defs.map((d) => d.code)); return { value: v, confidence: v?.confidence ?? 0 }; });
    if (!read) return { status: 'NO_TEMPLATE' as const, message: 'None of our live products works like this idea. Start it by hand with the product team.' };
    const src = live.find((l) => l.definition.code === read.template)!, code = `IDEA_${runId.replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    const built = buildDraft(src.definition, read, (o) => this.products.resolved(src.definition, { ...o, code }));
    const made = await this.prisma.withTenant(tenantId, async (tx) => {
      const act = await this.runtime.act(tx, { tenantId, agentCode: AGENT, runId, tool: 'draft_product', input: { code, idea: read, notes: built.notes }, subject, cid, now });
      if (act.status !== 'DRAFTED') return { blockReason: act.blockReason, version: null };
      return { blockReason: null, version: await this.products.draftFrom(tx, a, cid, src.id, { code, overrides: { ...built.overrides, code }, tests: built.tests, note: `Drafted by the product designer (AI) from the idea: ${idea}`.slice(0, 300) }) };
    });
    if (!made.version) return { status: 'BLOCKED' as const, blockReason: made.blockReason };
    const replay = await this.replays.run(a, cid, made.version.id), tests = await this.products.runTests(tenantId, made.version.id);
    return { status: 'DRAFTED' as const, versionId: made.version.id, code, template: read.template, idea: read, notes: built.notes, priceBeforePaisa: built.priceBeforePaisa, priceAfterPaisa: built.priceAfterPaisa, perPerson: built.perPerson, tests, replay, wording: await this.products.wording(tenantId, made.version.id) };
  }
}
