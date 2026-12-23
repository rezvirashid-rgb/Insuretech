import { Injectable, NotFoundException } from '@nestjs/common';
import { quote, resolveCoverages, validateDefinition, wording, type InputField, type ProductDefinition } from '@rokkhok/product-schemas';
import { instalments, premiumSplit, type Frequency } from '@rokkhok/kernel';
import { ClockService } from '../../platform/clock/clock.service';
import { PrismaService } from '../../platform/prisma/prisma.service';

import { ClimateService } from '../climate/climate.service';
const QUOTE_TTL_MS = 30 * 24 * 3600 * 1000;

/**
 * Cross-insurer catalogue. The platform (not a tenant) assembles comparisons, so reads run under
 * the audited system bypass and expose only LIVE versions. Quotes pin the exact version id.
 */
@Injectable()
export class CatalogService {
  constructor(private readonly prisma: PrismaService, private readonly clock: ClockService, private readonly climate: ClimateService) {}

  private async liveVersions(line?: string) {
    return this.prisma.withSystem('catalog read', (tx) =>
      tx.productVersion.findMany({
        where: { status: 'LIVE', ...(line ? { product: { line: line as never } } : {}) },
        include: { product: { include: { tenant: { select: { id: true, code: true, name: true, nameBn: true } } } } },
        orderBy: { createdAt: 'asc' },
      }));
  }

  async products(line?: string) {
    const rows = await this.liveVersions(line);
    return rows.map((v) => {
      const d = v.definition as unknown as ProductDefinition;
      return { versionId: v.id, code: d.code, line: v.product.line, name: d.name, description: d.description, takaful: d.takaful, insurer: v.product.tenant };
    });
  }

  /** Union of the input fields of every live product on the line, so the UI can render one form. */
  async inputs(line: string) {
    const rows = await this.liveVersions(line);
    const byKey = new Map<string, InputField>();
    for (const v of rows) for (const f of (v.definition as unknown as ProductDefinition).inputs) if (!f.hidden && !byKey.has(f.key)) byKey.set(f.key, f);
    return [...byKey.values()];
  }

  /** A stored quote with the exact product version it was priced on. */
  async quoted(quoteId: string) {
    return this.prisma.withSystem('quoted product', async (tx) => {
      const q = await tx.quote.findUnique({ where: { id: quoteId } });
      const v = q && (await tx.productVersion.findUnique({ where: { id: q.productVersionId } }));
      const d = v && validateDefinition(v.definition);
      if (!q || !d || !d.ok) return null;
      return { id: q.id, tenantId: q.tenantId, line: q.line, input: q.input as Record<string, unknown>, totalPaisa: q.totalPaisa === null ? null : Number(q.totalPaisa), expiresAt: q.expiresAt, definition: d.definition, coverages: resolveCoverages(d.definition.coverages, q.input as Record<string, unknown>) };
    });
  }

  /** What the customer sees before buying: the product, the price, and each way to pay it. */
  async summary(quoteId: string) {
    const q = await this.quoted(quoteId), now = await this.clock.now(); if (!q) throw new NotFoundException('Quote not found');
    const r = quote(q.definition, q.input);
    const split = r.premium ? premiumSplit({ ...r.premium.parts, total: r.premium.total }) : null;
    return {
      climate: q.definition.line === 'CLIMATE' ? await this.climate.offer(q.tenantId, q.definition, q.input, now) : undefined,
      id: q.id, line: q.line, name: q.definition.name, totalPaisa: q.totalPaisa, expired: q.expiresAt < now, freeLookDays: q.definition.lifecycle.freeLookDays, graceDays: q.definition.lifecycle.graceDays,
      payments: split ? q.definition.lifecycle.paymentFrequencies.map((f) => { const x = instalments(split, f as Frequency, now); return { frequency: f, count: x.length, firstPaisa: x[0].split.total }; }) : [],
    };
  }

  /** Policy wording for exactly what was quoted (ADR-018). */
  async quoteWording(quoteId: string) {
    const q = await this.quoted(quoteId); if (!q) throw new NotFoundException('Quote not found');
    return wording(q.definition, q.input);
  }
  async productWording(versionId: string) {
    const v = (await this.liveVersions()).find((x) => x.id === versionId), d = v && validateDefinition(v.definition);
    if (!d || !d.ok) throw new NotFoundException('Product not found');
    return wording(d.definition);
  }

  async quote(line: string, input: Record<string, unknown>, userId?: string) {
    const rows = await this.liveVersions(line);
    const now = await this.clock.now();
    if (line === 'CLIMATE') await this.climate.refresh(now);
    const results: unknown[] = [];
    for (const v of rows) {
      const parsed = validateDefinition(v.definition);
      if (!parsed.ok) continue;
      const def = parsed.definition;
      // Only pass the inputs this product declares; extra fields are ignored rather than rejected.
      const own = Object.fromEntries(def.inputs.filter((f) => !f.hidden).map((f) => [f.key, input[f.key]]).filter(([, x]) => x !== undefined));
      const r = quote(def, own);
      const stored = await this.prisma.withSystem('quote persist', (tx) => tx.quote.create({
        data: { tenantId: v.tenantId, productVersionId: v.id, line: v.product.line, input: own as never, result: r as never, totalPaisa: r.premium ? BigInt(r.premium.total) : null, expiresAt: new Date(now.getTime() + QUOTE_TTL_MS) },
      }));
      results.push({
        quoteId: stored.id, versionId: v.id, productCode: def.code, name: def.name, description: def.description, takaful: def.takaful,
        insurer: v.product.tenant, status: r.status, inputErrors: r.inputErrors, violations: r.violations,
        premium: r.premium, underwriting: r.underwriting, coverages: r.coverages,
        exclusions: def.exclusions, expiresAt: stored.expiresAt,
        climate: def.line === 'CLIMATE' && r.status === 'OK' ? await this.climate.offer(v.tenantId, def, own, now) : undefined,
      });
    }
    void userId;
    // Cheapest first among quotable results; others after.
    return (results as { premium: { total: number } | null }[]).sort((a, b) => (a.premium?.total ?? Infinity) - (b.premium?.total ?? Infinity));
  }
}
