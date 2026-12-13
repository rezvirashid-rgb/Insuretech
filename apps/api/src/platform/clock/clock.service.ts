import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Business clock (demo time travel). Real time + a per-tenant (or global) offset. */
@Injectable()
export class ClockService {
  constructor(private readonly prisma: PrismaService) {}

  async now(tenantId?: string | null): Promise<Date> {
    const offset = await this.offsetSeconds(tenantId);
    return new Date(Date.now() + offset * 1000);
  }

  async offsetSeconds(tenantId?: string | null): Promise<number> {
    const rows = await this.prisma.withSystem('clock read', (tx) =>
      tx.businessClock.findMany({ where: { OR: [{ tenantId: null }, ...(tenantId ? [{ tenantId }] : [])] } }),
    );
    return rows.reduce((a, r) => a + r.offsetSeconds, 0);
  }

  async advance(tenantId: string | null, seconds: number) {
    return this.prisma.withSystem('clock advance', async (tx) => {
      const existing = await tx.businessClock.findFirst({ where: { tenantId } });
      if (existing) return tx.businessClock.update({ where: { id: existing.id }, data: { offsetSeconds: existing.offsetSeconds + seconds } });
      return tx.businessClock.create({ data: { tenantId, offsetSeconds: seconds } });
    });
  }

  async reset(tenantId: string | null) {
    await this.prisma.withSystem('clock reset', (tx) => tx.businessClock.deleteMany({ where: { tenantId } }));
  }
}
