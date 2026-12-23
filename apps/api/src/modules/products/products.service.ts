import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, ProductVersionStatus } from '@prisma/client';
import { diffDefinitions, mergeDefinition, quote, runTestCases, validateDefinition, wording, type ProductDefinition, type TestCase } from '@rokkhok/product-schemas';
import { AuditService } from '../../platform/audit/audit.service';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { OutboxService } from '../../platform/outbox/outbox.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { ReplayService } from './replay.service';

type S = ProductVersionStatus;
/** Explicit lifecycle (ADR: maker-checker). Every transition is guarded, audited and emits an event. */
const TRANSITIONS: Record<string, { from: S[]; to: S }> = {
  submit: { from: ['DRAFT'], to: 'IN_REVIEW' },
  approve: { from: ['IN_REVIEW'], to: 'APPROVED' },
  reject: { from: ['IN_REVIEW'], to: 'DRAFT' },
  publish: { from: ['APPROVED'], to: 'LIVE' },
  suspend: { from: ['LIVE'], to: 'SUSPENDED' },
  resume: { from: ['SUSPENDED'], to: 'LIVE' },
  retire: { from: ['LIVE', 'SUSPENDED', 'APPROVED'], to: 'RETIRED' },
};
const TRANSITION_ROLES: Record<string, string[]> = {
  submit: ['PRODUCT_MANAGER', 'INSURER_ADMIN'],
  approve: ['HEAD_OF_UNDERWRITING'],
  reject: ['HEAD_OF_UNDERWRITING'],
  publish: ['INSURER_ADMIN', 'HEAD_OF_UNDERWRITING'],
  suspend: ['INSURER_ADMIN', 'HEAD_OF_UNDERWRITING'],
  resume: ['INSURER_ADMIN', 'HEAD_OF_UNDERWRITING'],
  retire: ['INSURER_ADMIN', 'HEAD_OF_UNDERWRITING'],
};
export type Transition = keyof typeof TRANSITIONS;
export const TRANSITION_NAMES = Object.keys(TRANSITIONS) as [string, ...string[]];

const json = (v: unknown) => v as Prisma.InputJsonValue;

@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly outbox: OutboxService, private readonly clock: ClockService, private readonly replays: ReplayService) {}

  // ---- reads ----
  async list(tenantId: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const products = await tx.product.findMany({ include: { versions: { orderBy: { versionNo: 'desc' }, select: { id: true, versionNo: true, status: true, definition: true, updatedAt: true } } }, orderBy: { code: 'asc' } });
      return products.map((p) => ({
        id: p.id, code: p.code, line: p.line,
        versions: p.versions.map((v) => ({ id: v.id, versionNo: v.versionNo, status: v.status, name: (v.definition as { name: unknown }).name, updatedAt: v.updatedAt })),
      }));
    });
  }

  async getVersion(tenantId: string, id: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const v = await this.load(tx, id);
      const testCases = await tx.productTestCase.findMany({ where: { productVersionId: id }, orderBy: { createdAt: 'asc' } });
      return { ...this.view(v), testCases };
    });
  }

  /** What the policy document will say under these rules, drafts included. */
  async wording(tenantId: string, id: string) { return this.prisma.withTenant(tenantId, async (tx) => wording(this.mustBeValid((await this.load(tx, id)).definition))); }

  async diff(tenantId: string, id: string, against?: string) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const v = await this.load(tx, id);
      const otherId = against ?? v.baseVersionId;
      if (!otherId) throw new BadRequestException('This version has no base; pass ?against=<versionId>');
      const other = await this.load(tx, otherId);
      return { from: otherId, to: id, changes: diffDefinitions(other.definition, v.definition) };
    });
  }

  // ---- authoring ----
  async create(a: AuthContext, cid: string, input: { definition?: unknown }) {
    const r = validateDefinition(input.definition);
    if (!r.ok) throw new UnprocessableEntityException({ message: 'Invalid product definition', issues: r.issues });
    const d = r.definition;
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const p = await this.makeProduct(tx, a, d.code, d.line).catch(this.dup);
      const v = await tx.productVersion.create({ data: { tenantId: a.tenantId!, productId: p.id, versionNo: 1, definition: json(d), makerUserId: a.userId, changeNote: 'Created' } });
      await this.log(tx, a, cid, 'product.created', v.id, { code: d.code, versionNo: 1 });
      return this.view(v);
    });
  }

  /** Clone into a NEW product that inherits from the source version (overrides start empty). */
  async clone(a: AuthContext, cid: string, sourceId: string, input: { code: string; name?: { en: string; bn?: string } }) {
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const src = await this.load(tx, sourceId);
      if (!['APPROVED', 'LIVE', 'SUSPENDED', 'RETIRED'].includes(src.status)) throw new ConflictException('Only an approved or live version can be cloned');
      const overrides: Record<string, unknown> = { code: input.code, ...(input.name ? { name: input.name } : {}) };
      const def = this.resolve(src.definition, overrides);
      const p = await this.makeProduct(tx, a, input.code, (def as ProductDefinition).line).catch(this.dup);
      const v = await tx.productVersion.create({ data: { tenantId: a.tenantId!, productId: p.id, versionNo: 1, baseVersionId: src.id, overrides: json(overrides), definition: json(def), makerUserId: a.userId, changeNote: `Cloned from ${(src.definition as { code: string }).code} v${src.versionNo}` } });
      await this.copyTests(tx, a.tenantId!, src.id, v.id);
      await this.log(tx, a, cid, 'product.cloned', v.id, { from: src.id, code: input.code });
      return this.view(v);
    });
  }

  /** The full rules of a base with changes on top, checked. */
  resolved(base: unknown, overrides: Record<string, unknown>) { return this.mustBeValid(this.resolve(base, overrides)); }

  /** A new draft product on top of a live one, with its own test cases. The person who asked for it is its maker. */
  async draftFrom(tx: Tx, a: AuthContext, cid: string, sourceId: string, o: { code: string; overrides: Record<string, unknown>; tests: TestCase[]; note: string }) {
    const src = await this.load(tx, sourceId);
    if (src.status !== 'LIVE') throw new ConflictException('The product this draft starts from is no longer on sale');
    const def = this.resolved(src.definition, o.overrides), p = await this.makeProduct(tx, a, o.code, def.line);
    const v = await tx.productVersion.create({ data: { tenantId: a.tenantId!, productId: p.id, versionNo: 1, baseVersionId: src.id, overrides: json(o.overrides), definition: json(def), makerUserId: a.userId, changeNote: o.note } });
    await tx.productTestCase.createMany({ data: o.tests.map((t) => ({ tenantId: a.tenantId!, productVersionId: v.id, name: t.name, input: json(t.input), expect: json(t.expect) })) });
    await this.log(tx, a, cid, 'product.drafted_from_idea', v.id, { from: src.id, code: o.code });
    return this.view(v);
  }

  /** New DRAFT version of the same product, inheriting from the given version. */
  async revise(a: AuthContext, cid: string, sourceId: string) {
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const src = await this.load(tx, sourceId);
      if (['DRAFT', 'IN_REVIEW'].includes(src.status)) throw new ConflictException('Revise an approved or live version');
      const open = await tx.productVersion.findFirst({ where: { productId: src.productId, status: { in: ['DRAFT', 'IN_REVIEW'] } } });
      if (open) throw new ConflictException(`Version ${open.versionNo} is already open for editing`);
      const last = await tx.productVersion.findFirst({ where: { productId: src.productId }, orderBy: { versionNo: 'desc' } });
      const v = await tx.productVersion.create({ data: { tenantId: a.tenantId!, productId: src.productId, versionNo: (last?.versionNo ?? 0) + 1, baseVersionId: src.id, overrides: {}, definition: json(src.definition), makerUserId: a.userId, changeNote: `Revision of v${src.versionNo}` } });
      await this.copyTests(tx, a.tenantId!, src.id, v.id);
      await this.log(tx, a, cid, 'product.revised', v.id, { from: src.id, versionNo: v.versionNo });
      return this.view(v);
    });
  }

  async setOverrides(a: AuthContext, cid: string, id: string, overrides: Record<string, unknown>, changeNote?: string) {
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const v = await this.load(tx, id);
      this.mustBeDraft(v);
      if (!v.baseVersionId) throw new BadRequestException('This version has no base; use PUT definition');
      const base = await this.load(tx, v.baseVersionId);
      const def = this.resolve(base.definition, overrides);
      this.mustBeValid(def);
      if ((def as { code: string }).code !== (base.definition as { code: string }).code && (def as { code: string }).code !== (await tx.product.findUniqueOrThrow({ where: { id: v.productId } })).code)
        throw new BadRequestException('Product code cannot be changed on an existing product');
      const u = await tx.productVersion.update({ where: { id }, data: { overrides: json(overrides), definition: json(def), changeNote: changeNote ?? v.changeNote } });
      await this.log(tx, a, cid, 'product.overrides_updated', id, { overrides });
      return this.view(u);
    });
  }

  async setDefinition(a: AuthContext, cid: string, id: string, definition: unknown) {
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const v = await this.load(tx, id);
      this.mustBeDraft(v);
      if (v.baseVersionId) throw new BadRequestException('This version inherits from a base; use PUT overrides');
      const d = this.mustBeValid(definition);
      const u = await tx.productVersion.update({ where: { id }, data: { definition: json(d) } });
      await this.log(tx, a, cid, 'product.definition_updated', id, {});
      return this.view(u);
    });
  }

  async addTestCase(a: AuthContext, cid: string, id: string, t: TestCase) {
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const v = await this.load(tx, id);
      this.mustBeDraft(v);
      const row = await tx.productTestCase.create({ data: { tenantId: a.tenantId!, productVersionId: id, name: t.name, input: json(t.input), expect: json(t.expect) } });
      await this.log(tx, a, cid, 'product.test_case_added', id, { name: t.name });
      return row;
    });
  }

  async deleteTestCase(a: AuthContext, cid: string, id: string, tcId: string) {
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const v = await this.load(tx, id);
      this.mustBeDraft(v);
      const r = await tx.productTestCase.deleteMany({ where: { id: tcId, productVersionId: id } });
      if (!r.count) throw new NotFoundException('Test case not found');
      await this.log(tx, a, cid, 'product.test_case_removed', id, { testCaseId: tcId });
      return { deleted: true };
    });
  }

  async runTests(tenantId: string, id: string) {
    return this.prisma.withTenant(tenantId, (tx) => this.runTestsTx(tx, id));
  }

  async previewQuote(tenantId: string, id: string, input: Record<string, unknown>) {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const v = await this.load(tx, id);
      const d = this.mustBeValid(v.definition);
      return quote(d, input);
    });
  }

  // ---- lifecycle ----
  async transition(a: AuthContext, cid: string, id: string, name: string, body: { note?: string; regulatoryApprovalRef?: string; replayId?: string }) {
    const t = TRANSITIONS[name];
    if (!t) throw new BadRequestException('Unknown transition');
    if (!a.roles.some((r) => TRANSITION_ROLES[name].includes(r))) throw new ForbiddenException(`Requires one of: ${TRANSITION_ROLES[name].join(', ')}`);
    return this.prisma.withTenant(a.tenantId!, async (tx) => {
      const v = await this.load(tx, id);
      if (!t.from.includes(v.status)) throw new ConflictException(`Cannot ${name} a ${v.status} version`);
      const data: Prisma.ProductVersionUncheckedUpdateInput = { status: t.to };

      if (name === 'submit') {
        this.mustBeValid(v.definition);
        const out = await this.runTestsTx(tx, id);
        if (!out.total) throw new UnprocessableEntityException('Add at least one test case before submitting');
        if (out.failed) throw new UnprocessableEntityException({ message: 'All test cases must pass before submitting', results: out.results });
        data.submittedByUserId = a.userId;
      }
      if (name === 'approve' || name === 'reject') {
        if (v.makerUserId === a.userId || v.submittedByUserId === a.userId) throw new ForbiddenException('Maker-checker: the approver must be a different person from the maker and the submitter');
        data.checkerUserId = a.userId; data.reviewNote = body.note ?? null;
        if (name === 'reject' && !body.note) throw new BadRequestException('A rejection needs a note');
      }
      if (name === 'publish') {
        const ref = body.regulatoryApprovalRef ?? v.regulatoryApprovalRef;
        if (!ref) throw new UnprocessableEntityException('regulatoryApprovalRef is required to publish (placeholder in the POC)');
        const out = await this.runTestsTx(tx, id);
        if (out.failed || !out.total) throw new UnprocessableEntityException('All test cases must pass to publish');
        await this.replays.mustMatch(tx, v, body.replayId);
        data.regulatoryApprovalRef = ref;
        data.effectiveFrom = await this.clock.now(a.tenantId);
        await tx.productVersion.updateMany({ where: { productId: v.productId, status: 'LIVE', id: { not: id } }, data: { status: 'RETIRED' } });
      }
      const u = await tx.productVersion.update({ where: { id }, data });
      await this.log(tx, a, cid, `product.${name}`, id, { from: v.status, to: t.to, note: body.note ?? null, ...(name === 'publish' ? { replayId: body.replayId } : {}) }, v.status);
      await this.outbox.emit(tx, { tenantId: a.tenantId, type: `ProductVersion${name[0].toUpperCase()}${name.slice(1)}`, payload: { versionId: id, from: v.status, to: t.to }, correlationId: cid });
      return this.view(u);
    });
  }

  // ---- helpers ----
  private async runTestsTx(tx: Tx, id: string) {
    const v = await this.load(tx, id);
    const d = this.mustBeValid(v.definition);
    const rows = await tx.productTestCase.findMany({ where: { productVersionId: id }, orderBy: { createdAt: 'asc' } });
    const results = runTestCases(d, rows.map((r) => ({ name: r.name, input: r.input as never, expect: r.expect as never })));
    return { total: results.length, passed: results.filter((r) => r.passed).length, failed: results.filter((r) => !r.passed).length, results };
  }
  private async load(tx: Tx, id: string) {
    const v = await tx.productVersion.findUnique({ where: { id } });
    if (!v) throw new NotFoundException('Product version not found'); // RLS makes other tenants' rows invisible too
    return v;
  }
  private view(v: Awaited<ReturnType<ProductsService['load']>>) { return { ...v }; }
  private resolve(base: unknown, overrides: unknown) { return mergeDefinition(base, overrides); }
  private mustBeValid(raw: unknown): ProductDefinition {
    const r = validateDefinition(raw);
    if (!r.ok) throw new UnprocessableEntityException({ message: 'Invalid product definition', issues: r.issues });
    return r.definition;
  }
  private mustBeDraft(v: { status: S }) { if (v.status !== 'DRAFT') throw new ConflictException(`Only a DRAFT version can be edited (this one is ${v.status})`); }
  private makeProduct(tx: Tx, a: AuthContext, code: string, line: 'HEALTH' | 'MOTOR' | 'LIFE' | 'CLIMATE') {
    return tx.product.create({ data: { tenantId: a.tenantId!, code, line } });
  }
  private dup = (e: unknown): never => {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') throw new ConflictException('A product with this code already exists');
    throw e;
  };
  private async copyTests(tx: Tx, tenantId: string, from: string, to: string) {
    const rows = await tx.productTestCase.findMany({ where: { productVersionId: from } });
    if (rows.length) await tx.productTestCase.createMany({ data: rows.map((r) => ({ tenantId, productVersionId: to, name: r.name, input: json(r.input), expect: json(r.expect) })) });
  }
  private log(tx: Tx, a: AuthContext, cid: string, action: string, id: string, after: unknown, before?: unknown) {
    return this.audit.record(tx, { tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId, action, entityType: 'product_version', entityId: id, before: before === undefined ? undefined : { status: before }, after, correlationId: cid });
  }
}
