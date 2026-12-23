import { ConflictException, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { checkTrigger, coverPeriod, newest, capacity, keptOf } from '@rokkhok/kernel';
import { validateDefinition } from '@rokkhok/product-schemas';
import type { Policy } from '@prisma/client';
import { HazardPort, type Danger, type NewReading, type Station } from '../../adapters/hazard/hazard.port';
import { SmsPort } from '../../adapters/sms/sms.port';
import { ClockService } from '../../platform/clock/clock.service';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { settingAt } from '../ledger/settings';
import { asReading, metricOf, ruleOf, termsOf, type ClimateProduct } from './terms';

const HOUR = 3600000, DAY = 24 * HOUR;
/** Why nobody can buy right now. The customer reads these words. */
export const CLOSED = {
  RIVER_NEAR_LINE: { en: 'Sales are closed here because the measurement is close to the line', bn: 'পরিমাপ সীমার কাছে চলে আসায় এখানে বিক্রি বন্ধ আছে' },
  NO_MEASUREMENT: { en: 'Sales are closed here because we have no fresh measurement', bn: 'নতুন পরিমাপ না থাকায় এখানে বিক্রি বন্ধ আছে' },
  AREA_FULL: { en: 'We cannot take more families here: we only promise what we can pay', bn: 'এখানে আর পরিবার নেওয়া যাচ্ছে না: যতটা দিতে পারব শুধু ততটাই কথা দিই' },
} as const;
export type ClosedWhy = keyof typeof CLOSED;
export interface FamilyIn { memberNo: string; partyId?: string; name: string; mobile: string | null; walletProvider?: string; walletAccount?: string | null }

/** Selling climate cover (ADR-024): measurements, how much we may promise, and who is covered from when until when. */
/** Invented: the share of covered families still flooded when the river stops just short of the line. */
const MISSED_SHARE = 0.15;

@Injectable()
export class ClimateService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Climate');
  private timer?: NodeJS.Timeout; private busy = false;
  constructor(private readonly prisma: PrismaService, private readonly clock: ClockService, private readonly hazard: HazardPort, private readonly sms: SmsPort) {}
  private listener?: () => Promise<unknown>;
  /** The event side asks to hear when new measurements were shown on purpose, so that it looks at once. */
  afterReadings(f: () => Promise<unknown>) { this.listener = f; }
  onModuleInit() { if (process.env.OUTBOX_POLL !== 'off') this.timer = setInterval(() => void this.sweep().catch((e) => this.log.error(e)), 10_000); }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }
  async sweep() {
    if (this.busy) return; this.busy = true;
    try { await this.refresh(await this.clock.now()); await this.tellFamilies(); } finally { this.busy = false; }
  }

  // ---- measurements ----
  async products(tx: Tx, tenantId?: string) {
    const rows = await tx.productVersion.findMany({ where: { status: 'LIVE', product: { line: 'CLIMATE' }, ...(tenantId ? { tenantId } : {}) }, orderBy: { createdAt: 'asc' } });
    return rows.flatMap((v) => { const d = validateDefinition(v.definition); return d.ok && d.definition.line === 'CLIMATE' ? [{ id: v.id, tenantId: v.tenantId, def: d.definition as ClimateProduct }] : []; });
  }
  /** Fetches what we do not have yet. A source that fails never stops a sale or a payment here; old data closes sales by itself. */
  async refresh(now: Date) {
    const { stations, last } = await this.prisma.withSystem('measuring points', async (tx) => {
      const m = new Map<string, Station>();
      for (const p of await this.products(tx)) for (const a of p.def.climate.areas) m.set(a.station, { station: a.station, danger: p.def.climate.danger });
      for (const c of await tx.climateCover.findMany({ where: { status: 'ACTIVE', endsAt: { gt: now } }, distinct: ['station'], select: { station: true, danger: true } })) m.set(c.station, { station: c.station, danger: c.danger as Danger });
      return { stations: [...m.values()], last: (await tx.hazardReading.aggregate({ where: { at: { lte: now } }, _max: { at: true } }))._max.at };
    });
    if (!stations.length || (last && Math.floor(last.getTime() / (6 * HOUR)) === Math.floor(now.getTime() / (6 * HOUR)))) return { received: 0 };
    return this.pull(stations, new Date(Math.max(last?.getTime() ?? 0, now.getTime() - 30 * DAY)), now);
  }
  async pull(stations: Station[], from: Date, now: Date) {
    try { return await this.receive(await this.hazard.since(stations, from, now)); } catch (e) { this.log.error(`measurements: ${(e as Error).message}`); return { received: 0 }; }
  }
  /** Stores readings. The same one twice changes nothing; a different value for the same moment becomes a new revision. */
  async receive(rs: NewReading[]) {
    if (!rs.length) return { received: 0 };
    return this.prisma.withSystem('store measurements', async (tx) => {
      const added = (await tx.hazardReading.createMany({ data: rs, skipDuplicates: true })).count;
      if (added === rs.length) return { received: added };
      const key = (r: { source: string; station: string; metric: string; kind: string; at: Date }) => [r.source, r.station, r.metric, r.kind, r.at.getTime()].join('|');
      const have = new Map(newest((await tx.hazardReading.findMany({ where: { station: { in: [...new Set(rs.map((r) => r.station))] }, at: { in: [...new Set(rs.map((r) => r.at.getTime()))].map((t) => new Date(t)) } } })).map(asReading)).map((r) => [key(r), r]));
      const changed = rs.filter((r) => { const h = have.get(key(r)); return h && (h.value !== r.value || h.doubtful !== (r.doubtful ?? false)); });
      return { received: added + (changed.length ? (await tx.hazardReading.createMany({ data: changed.map((r) => ({ ...r, revision: have.get(key(r))!.revision + 1 })), skipDuplicates: true })).count : 0) };
    });
  }
  readings(tx: Tx, stations: string[], now: Date, days = 4) { return tx.hazardReading.findMany({ where: { station: { in: stations }, at: { lte: now, gt: new Date(now.getTime() - days * DAY) } }, orderBy: { at: 'asc' } }); }
  /** Places with covered families and no fresh measurement: silence must never look like "no flood". */
  async silent(tx: Tx, tenantId: string, now: Date) {
    const covered = await tx.climateCover.findMany({ where: { tenantId, status: 'ACTIVE', endsAt: { gt: now } }, distinct: ['station'], select: { station: true } });
    const fresh = new Set((await tx.hazardReading.findMany({ where: { at: { lte: now, gt: new Date(now.getTime() - 24 * HOUR) }, metric: { not: 'FLOODED' }, kind: 'MEASURED', doubtful: false }, distinct: ['station'], select: { station: true } })).map((r) => r.station));
    return covered.filter((c) => !fresh.has(c.station)).length;
  }

  // ---- how much we may still promise ----
  /** What families with overlapping cover could cost us in one event. */
  private async promised(tx: Tx, tenantId: string, danger: string, p: { from: Date; to: Date }, now: Date, but: string | null) {
    const rows = await tx.$queryRaw<{ area: string; v: bigint; n: bigint }[]>`SELECT area, sum(sum_paisa)::bigint AS v, count(*) AS n FROM climate_cover WHERE tenant_id = ${tenantId}::uuid AND danger = ${danger}
      AND (status = 'ACTIVE' OR (status = 'HELD' AND held_until > ${now})) AND starts_at < ${p.to} AND ends_at > ${p.from} AND (${but}::uuid IS NULL OR policy_id <> ${but}::uuid) GROUP BY area`;
    return { byArea: new Map(rows.map((r) => [r.area, { paisa: Number(r.v), families: Number(r.n) }])), paisa: rows.reduce((s, r) => s + Number(r.v), 0), families: rows.reduce((s, r) => s + Number(r.n), 0) };
  }
  /** The most one event may cost before reinsurance: the board's ceiling, or less if reinsurance would leave us with more than we accept. */
  async perEvent(tx: Tx, tenantId: string, board: number, now: Date): Promise<number> {
    const { cedeBps, cover } = await this.reinsurance(tx, tenantId, now);
    return cover ? Math.min(board, capacity(cover.acceptPaisa, cedeBps, cover)) : board;
  }
  private async reinsurance(tx: Tx, tenantId: string, now: Date) {
    return { cedeBps: (await settingAt(tx, tenantId, 'TREATY', now))?.value.lines.CLIMATE ?? 0, cover: (await settingAt(tx, tenantId, 'EVENT_COVER', now))?.value ?? null };
  }

  /** Bad years on today's book, and on a book sold to the ceiling. Invented assumptions; no forecast. */
  async stress(tenantId: string) {
    const now = await this.clock.now(tenantId);
    return this.prisma.withTenant(tenantId, async (tx) => {
      const { cedeBps, cover } = await this.reinsurance(tx, tenantId, now), ceiling = (await settingAt(tx, tenantId, 'CLIMATE_CEILINGS', now))?.value;
      const covers = await tx.$queryRaw<{ area: string; danger: string; v: bigint; n: bigint }[]>`SELECT area, danger, sum(sum_paisa)::bigint AS v, count(*) AS n FROM climate_cover WHERE tenant_id = ${tenantId}::uuid AND status = 'ACTIVE' AND ends_at > ${now} GROUP BY area, danger`;
      const names = new Map((await this.products(tx, tenantId)).flatMap((p) => p.def.climate.areas.map((a) => [a.code, termsOf(p.def, { [p.def.climate.areaInput]: a.code, payout: 'T5' }).areaName.en] as const)));
      const row = (name: string, families: number, grossPaisa: number, missed: number) => ({ name, families, grossPaisa, missed, ...keptOf(grossPaisa, cedeBps, cover), keptWithoutPaisa: keptOf(grossPaisa, cedeBps, null).keptPaisa });
      const of = (danger: string) => covers.filter((c) => c.danger === danger), sum = (rows: typeof covers) => [rows.reduce((s, c) => s + Number(c.n), 0), rows.reduce((s, c) => s + Number(c.v), 0)] as const;
      const floods = of('FLOOD'), rows = [
        ...floods.map((c) => row(`Full flood in ${names.get(c.area) ?? c.area}`, ...sum([c]), 0)),
        row('Full flood in every area at once', ...sum(floods), 0),
        row('River stops just below the line everywhere', 0, 0, Math.round(sum(floods)[0] * MISSED_SHARE)),
        row('Strong earthquake in Dhaka', ...sum(of('EARTHQUAKE')), 0),
        ...(ceiling ? [row('One flood with sales full to the ceiling', 0, await this.perEvent(tx, tenantId, ceiling.perFloodPaisa, now), 0)] : []),
      ];
      return { coverName: cover?.name ?? null, missedSharePct: MISSED_SHARE * 100, rows };
    });
  }
  async state(tx: Tx, tenantId: string, d: ClimateProduct, input: Record<string, unknown>, now: Date, but: string | null = null): Promise<{ why: ClosedWhy | null; roomPaisa: number; period: { from: Date; to: Date } }> {
    const t = termsOf(d, input), period = coverPeriod(t, now), ceiling = (await settingAt(tx, tenantId, 'CLIMATE_CEILINGS', now))?.value;
    const p = await this.promised(tx, tenantId, t.danger, period, now, but);
    const roomPaisa = ceiling ? Math.max(0, Math.min(ceiling.perAreaPaisa - (p.byArea.get(t.area)?.paisa ?? 0), await this.perEvent(tx, tenantId, t.danger === 'FLOOD' ? ceiling.perFloodPaisa : ceiling.perQuakePaisa, now) - p.paisa)) : 0;
    const main = newest((await this.readings(tx, [t.station], now)).map(asReading)).filter((r) => r.metric === metricOf(t.danger)), fresh = main.filter((r) => now.getTime() - r.at.getTime() <= 24 * HOUR);
    const why: ClosedWhy | null = !fresh.some((r) => r.kind === 'MEASURED' && !r.doubtful) ? 'NO_MEASUREMENT' : (t.danger === 'EARTHQUAKE' ? main.filter((r) => now.getTime() - r.at.getTime() <= 3 * DAY) : fresh).some((r) => r.value >= t.line - t.stopSalesWithin) ? 'RIVER_NEAR_LINE' : t.sumPaisa * t.families > roomPaisa ? 'AREA_FULL' : null;
    return { why, roomPaisa, period };
  }
  /** Everything a buyer must see before paying: the line, how often it was crossed, and that damage below it pays nothing. */
  async offer(tenantId: string, d: ClimateProduct, input: Record<string, unknown>, now: Date) {
    const t = termsOf(d, input), s = await this.prisma.withSystem('climate offer', (tx) => this.state(tx, tenantId, d, input, now));
    return { danger: t.danger, area: t.area, areaName: t.areaName, line: t.line, floodedPct: t.floodedPct, history: t.history, stages: t.stages.map(({ code, name, sharePct, when }) => ({ code, name, sharePct, when })), startsAt: s.period.from, endsAt: s.period.to, open: !s.why, closed: s.why ? CLOSED[s.why] : null };
  }
  private async product(tx: Tx, versionId: string) {
    const d = validateDefinition((await tx.productVersion.findUniqueOrThrow({ where: { id: versionId } })).definition);
    if (!d.ok || d.definition.line !== 'CLIMATE') throw new ConflictException('Product definition invalid');
    return d.definition as ClimateProduct;
  }
  private lock(tx: Tx, tenantId: string) { return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${tenantId + 'climate'}))`; }

  /** Keeps room for a buyer until they pay. The lock makes sure two buyers never get the same last place. */
  async hold(tx: Tx, p: Policy, families: FamilyIn[], now: Date, minutes = 60) {
    await this.lock(tx, p.tenantId);
    const d = await this.product(tx, p.productVersionId), t = termsOf(d, p.input as Record<string, unknown>), s = await this.state(tx, p.tenantId, d, p.input as Record<string, unknown>, now);
    if (s.why) throw new ConflictException(CLOSED[s.why].en);
    const own = families.flatMap((f) => (f.partyId ? [f.partyId] : []));
    if (own.length && (await tx.climateCover.count({ where: { tenantId: p.tenantId, partyId: { in: own }, danger: t.danger, startsAt: { lt: s.period.to }, endsAt: { gt: s.period.from }, OR: [{ status: 'ACTIVE' }, { status: 'HELD', heldUntil: { gt: now } }] } }))) throw new ConflictException('You already have this cover for the same time');
    await tx.climateCover.createMany({ data: families.map((f) => ({ ...f, tenantId: p.tenantId, policyId: p.id, danger: t.danger, area: t.area, station: t.station, sumPaisa: BigInt(t.sumPaisa), heldUntil: new Date(now.getTime() + minutes * 60000), startsAt: s.period.from, endsAt: s.period.to })) });
  }
  /** On payment. Everything is checked again, because the river may have risen since. */
  async start(tx: Tx, p: Policy, now: Date): Promise<{ from: Date; to: Date } | { refused: string }> {
    await this.lock(tx, p.tenantId);
    const s = await this.state(tx, p.tenantId, await this.product(tx, p.productVersionId), p.input as Record<string, unknown>, now, p.id);
    if (s.why) { await this.end(tx, p.id); return { refused: CLOSED[s.why].en.charAt(0).toLowerCase() + CLOSED[s.why].en.slice(1) }; }
    await tx.climateCover.updateMany({ where: { policyId: p.id }, data: { status: 'ACTIVE', startsAt: s.period.from, endsAt: s.period.to } });
    return s.period;
  }
  async end(tx: Tx, policyId: string) { await tx.climateCover.updateMany({ where: { policyId, status: { not: 'ENDED' } }, data: { status: 'ENDED' } }); }
  async mine(tx: Tx, partyId: string) {
    const rows = await tx.climateCover.findMany({ where: { partyId } }), ps = new Map((await this.products(tx)).flatMap((p) => p.def.climate.areas.map((a) => [a.station, p.def] as const)));
    return new Map(rows.map((c) => { const d = ps.get(c.station), a = d?.climate.areas.find((x) => x.code === c.area); return [c.policyId, { danger: c.danger, area: c.area, areaName: d?.inputs.find((i) => i.key === d.climate.areaInput)?.options?.find((o) => o.value === c.area)?.label ?? { en: c.area }, sumPaisa: Number(c.sumPaisa), startsAt: c.startsAt, endsAt: c.endsAt, line: a ? Object.values(a.lines)[0] : null }]; }));
  }
  /** Families on an organisation's list hear from us that they are covered. Goes on after a restart, once per family. */
  async tellFamilies(limit = 200) {
    const rows = await this.prisma.withSystem('tell families', (tx) => tx.climateCover.findMany({ where: { status: 'ACTIVE', toldAt: null, memberNo: { not: '' }, mobile: { not: null } }, take: limit }));
    for (const c of rows) {
      const mine = await this.prisma.withSystem('tell families', (tx) => tx.climateCover.updateMany({ where: { id: c.id, toldAt: null }, data: { toldAt: new Date() } }));
      if (mine.count) await this.sms.send({ to: c.mobile!, kind: 'FAMILY_COVERED', body: `Rokkhok: ${c.name}, you are covered for ${c.danger === 'FLOOD' ? 'floods' : 'earthquakes'} in ${c.area} from ${c.startsAt.toISOString().slice(0, 10)} to ${c.endsAt.toISOString().slice(0, 10)}. If the line is crossed, Tk ${Number(c.sumPaisa) / 100} comes to ${c.walletProvider} ${c.walletAccount}. You pay nothing and need no form. (synthetic demo)` });
    }
    return rows.length;
  }

  // ---- the Climate page ----
  async overview(tenantId: string) {
    const now = await this.clock.now(tenantId); await this.refresh(now);
    return this.prisma.withTenant(tenantId, async (tx) => {
      const ceiling = (await settingAt(tx, tenantId, 'CLIMATE_CEILINGS', now))?.value ?? null, products = await this.products(tx, tenantId), all = await this.readings(tx, products.flatMap((p) => p.def.climate.areas.map((a) => a.station)), now, 30);
      return { now, ceiling, silent: await this.silent(tx, tenantId, now), products: await Promise.all(products.map(async ({ def: d }) => {
        const p = await this.promised(tx, tenantId, d.climate.danger, coverPeriod(d.climate, now), now, null);
        return { code: d.code, name: d.name, danger: d.climate.danger, areaInput: d.climate.areaInput, payouts: d.inputs.find((i) => i.key === 'payout')?.options ?? [], paisa: p.paisa, families: p.families, ceilingPaisa: ceiling ? await this.perEvent(tx, tenantId, d.climate.danger === 'FLOOD' ? ceiling.perFloodPaisa : ceiling.perQuakePaisa, now) : 0, areas: await Promise.all(d.climate.areas.map(async (a) => {
          const input = { [d.climate.areaInput]: a.code, payout: 'T5' }, t = termsOf(d, input), s = await this.state(tx, tenantId, d, input, now), rs = newest(all.filter((r) => r.station === a.station).map(asReading)), main = rs.filter((r) => r.metric === metricOf(t.danger));
          return { code: a.code, name: t.areaName, station: a.station, line: t.line, floodedPct: t.floodedPct, startsAt: s.period.from, endsAt: s.period.to, closed: s.why, paisa: p.byArea.get(a.code)?.paisa ?? 0, families: p.byArea.get(a.code)?.families ?? 0, roomPaisa: s.roomPaisa,
            stages: d.climate.stages.map((x) => ({ code: x.code, name: x.name, sharePct: x.sharePct, release: x.release, ...checkTrigger(ruleOf(d, a.code, x.code), rs, now), used: undefined })),
            latest: Object.values(Object.fromEntries([...rs].reverse().map((r) => [`${r.metric}|${r.kind}|${r.source}`, { metric: r.metric, kind: r.kind, source: r.source, value: r.value, at: r.at, doubtful: r.doubtful }]))),
            measured: main.filter((r) => r.kind === 'MEASURED' && r.source === main.find((x) => x.kind === 'MEASURED')?.source).reverse().map((r) => ({ at: r.at, value: r.value })), forecast: main.filter((r) => r.kind === 'FORECAST').reverse().map((r) => ({ at: r.at, value: r.value })) };
        })) };
      })) };
    });
  }
  /** What an organisation can choose from. No figures about other customers. */
  async choices(tenantId: string) { return (await this.overview(tenantId)).products.map((p) => ({ code: p.code, name: p.name, danger: p.danger, payouts: p.payouts, areas: p.areas.map((a) => ({ code: a.code, name: a.name, startsAt: a.startsAt, endsAt: a.endsAt, line: a.line, closed: a.closed ? CLOSED[a.closed] : null })) })); }

  /** Demo only: from now on the pretend station says this. */
  async pretend(o: { station: string; metric: string; kind?: string; source?: string; value: number | null; doubtful?: boolean }) {
    const now = await this.clock.now(); await this.refresh(now);
    await this.prisma.withSystem('demo hazard', (tx) => tx.mockHazard.create({ data: { ...o, from: now } }));
    const out = await this.pull([{ station: o.station, danger: o.metric === 'SHAKING' ? 'EARTHQUAKE' : 'FLOOD' }], new Date(now.getTime() - 1), now);
    await this.listener?.();
    return out;
  }
}
