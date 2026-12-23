import { Injectable } from '@nestjs/common';
import { dayOf } from '@rokkhok/kernel';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { HazardPort, type NewReading, type Station } from './hazard.port';

const SLOT = 6 * 3600000;
const SIGNALS = {
  FLOOD: [['LEVEL', 'MEASURED', 'DEMO_RIVER_OFFICE'], ['LEVEL', 'FORECAST', 'DEMO_RIVER_OFFICE'], ['FLOODED', 'MEASURED', 'DEMO_SATELLITE']],
  EARTHQUAKE: [['SHAKING', 'MEASURED', 'DEMO_SENSORS'], ['SHAKING', 'MEASURED', 'DEMO_SEISMIC_OFFICE'], ['SHAKING', 'MEASURED', 'DEMO_WORLD_FEED']],
} as const;
const noise = (s: string) => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };

/** Invented values every six hours: rivers rise in the monsoon and stay well below every line, until the demo says otherwise. */
@Injectable()
export class MockHazardAdapter extends HazardPort {
  constructor(private readonly prisma: PrismaService) { super(); }
  async since(stations: Station[], from: Date, to: Date): Promise<NewReading[]> {
    const plan = await this.prisma.withSystem('mock hazard', (tx) => tx.mockHazard.findMany({ where: { from: { lte: to } }, orderBy: { seq: 'desc' } }));
    const times = new Set<number>(plan.map((p) => p.from.getTime()).filter((t) => t > from.getTime()));
    for (let t = Math.floor(to.getTime() / SLOT) * SLOT; t > from.getTime(); t -= SLOT) times.add(t);
    const out: NewReading[] = [];
    for (const s of stations) for (const t of times) for (const [metric, kind, source] of SIGNALS[s.danger]) {
      const at = new Date(t), p = plan.find((x) => x.station === s.station && x.metric === metric && (!x.kind || x.kind === kind) && (!x.source || x.source === source) && x.from <= at);
      if (p && p.value === null) continue;
      out.push({ station: s.station, metric, kind, source, at, value: p?.value ?? this.usual(s.station, metric, kind, at), doubtful: p?.doubtful ?? false });
    }
    return out;
  }
  private usual(station: string, metric: string, kind: string, at: Date) {
    const n = noise(`${station}${metric}${kind}${at.getTime()}`), md = Number(dayOf(at).slice(5, 7)) + Number(dayOf(at).slice(8)) / 31;
    if (metric === 'SHAKING') return n % 4;
    const wet = Math.max(0, Math.sin(((md - 5.5) / 5) * Math.PI)) * (md > 5.5 && md < 10.5 ? 1 : 0);
    return metric === 'FLOODED' ? Math.round(2 + 6 * wet) + (n % 2) : Math.round(380 + (noise(station) % 40) + 160 * wet) + (n % 12);
  }
}
