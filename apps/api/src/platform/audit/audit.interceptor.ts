import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable, from } from 'rxjs';
import { mergeMap } from 'rxjs/operators';
import type { Request } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { AuditService } from './audit.service';

// `billText` and `question` carry health details in free text: the audit log is permanent, so they never enter it.
const SENSITIVE = new Set(['code', 'otp', 'password', 'refreshToken', 'token', 'billText', 'question']);
const redact = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(redact);
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v as object).map(([k, x]) => [k, SENSITIVE.has(k) ? '[redacted]' : redact(x)]));
  }
  return v;
};

/** Baseline audit trail: every successful mutating request by an authenticated actor is recorded. */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  intercept(ctx: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = ctx.switchToHttp().getRequest<Request>();
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) return next.handle();
    return next.handle().pipe(
      mergeMap((body) => {
        const a = req.auth;
        if (!a) return from(Promise.resolve(body));
        return from(
          this.prisma.withScope(a.tenantId, 'audit http', (tx) =>
            this.audit.record(tx, {
              tenantId: a.tenantId, actorUserId: a.userId, actorOrgId: a.orgId,
              action: `http.${req.method} ${req.route?.path ?? req.path}`,
              after: redact(req.body), correlationId: req.correlationId,
            }),
          ).then(() => body),
        );
      }),
    );
  }
}
