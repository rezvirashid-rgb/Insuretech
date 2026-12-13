import {
  CallHandler, ConflictException, ExecutionContext, Injectable, NestInterceptor, UnprocessableEntityException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { Observable, from, of } from 'rxjs';
import { mergeMap } from 'rxjs/operators';
import type { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { canonical } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Idempotency for POST requests that carry an `Idempotency-Key` header.
 * Same key + same payload => replay the stored response. Same key + different payload => 422.
 * Same key while the first request is still running => 409.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const res = ctx.switchToHttp().getResponse<Response>();
    const key = req.header('idempotency-key');
    if (req.method !== 'POST' || !key) return next.handle();
    if (!/^[\w.:-]{8,128}$/.test(key)) throw new UnprocessableEntityException('Invalid Idempotency-Key');

    const scope = `${req.auth?.userId ?? req.ip}:${req.method}:${req.route?.path ?? req.path}`;
    const requestHash = createHash('sha256').update(canonical(req.body ?? null)).digest('hex');

    return from(this.begin(scope, key, requestHash, req.auth?.tenantId ?? null)).pipe(
      mergeMap((state) => {
        if (state.kind === 'replay') { res.status(state.status); return of(state.body); }
        return next.handle().pipe(
          mergeMap((body) => from(this.finish(state.id, res.statusCode, body)).pipe(mergeMap(() => of(body)))),
        );
      }),
    );
  }

  private async begin(scope: string, key: string, requestHash: string, tenantId: string | null) {
    try {
      const row = await this.prisma.withSystem('idempotency begin', (tx) =>
        tx.idempotencyKey.create({ data: { scope, key, requestHash, tenantId } }));
      return { kind: 'new' as const, id: row.id };
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') throw e;
      const row = await this.prisma.withSystem('idempotency lookup', (tx) =>
        tx.idempotencyKey.findUniqueOrThrow({ where: { scope_key: { scope, key } } }));
      if (row.requestHash !== requestHash) throw new UnprocessableEntityException('Idempotency-Key reused with a different request');
      if (row.responseStatus === null) throw new ConflictException('A request with this Idempotency-Key is still in progress');
      return { kind: 'replay' as const, status: row.responseStatus, body: row.responseBody };
    }
  }

  private finish(id: string, status: number, body: unknown) {
    return this.prisma.withSystem('idempotency finish', (tx) =>
      tx.idempotencyKey.update({
        where: { id }, data: { responseStatus: status, responseBody: (body ?? Prisma.JsonNull) as Prisma.InputJsonValue },
      }));
  }
}
