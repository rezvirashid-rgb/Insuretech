import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { EventEmitter } from 'node:events';
import { Prisma } from '@prisma/client';
import { PrismaService, Tx } from '../prisma/prisma.service';

export interface DomainEvent { id: string; tenantId: string | null; type: string; payload: unknown; correlationId: string | null }

/**
 * Transactional outbox (ADR-005). `emit` writes inside the caller's transaction; the dispatcher
 * publishes to an in-process bus with at-least-once semantics. Consumers must be idempotent.
 */
@Injectable()
export class OutboxService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Outbox');
  readonly bus = new EventEmitter();
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  emit(tx: Tx, e: { tenantId: string | null; type: string; payload: unknown; correlationId?: string | null }) {
    return tx.outboxEvent.create({
      data: { tenantId: e.tenantId, type: e.type, payload: e.payload as Prisma.InputJsonValue, correlationId: e.correlationId ?? null },
    });
  }

  onModuleInit() {
    if (process.env.OUTBOX_POLL === 'off') return;
    this.timer = setInterval(() => void this.dispatchPending().catch((err) => this.log.error(err)), 1000);
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async dispatchPending(limit = 50): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      return await this.prisma.withSystem('outbox dispatch', async (tx) => {
        const rows = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM outbox_event WHERE published_at IS NULL
          ORDER BY created_at LIMIT ${limit} FOR UPDATE SKIP LOCKED`;
        let n = 0;
        for (const { id } of rows) {
          const ev = await tx.outboxEvent.findUniqueOrThrow({ where: { id } });
          try {
            this.bus.emit(ev.type, { id: ev.id, tenantId: ev.tenantId, type: ev.type, payload: ev.payload, correlationId: ev.correlationId } as DomainEvent);
            await tx.outboxEvent.update({ where: { id }, data: { publishedAt: new Date(), attempts: { increment: 1 } } });
            n++;
          } catch (err) {
            this.log.error(`event ${id} failed: ${String(err)}`);
            await tx.outboxEvent.update({ where: { id }, data: { attempts: { increment: 1 } } });
          }
        }
        return n;
      });
    } finally { this.running = false; }
  }
}
