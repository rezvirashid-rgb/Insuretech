import 'reflect-metadata';
import { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { json, type NextFunction, type Request, type Response } from 'express';
import { AppModule } from './app.module';
import { env } from './platform/env';
import { correlationMiddleware } from './platform/http/correlation.middleware';
import { rateLimit } from './platform/http/rate-limit.middleware';

export async function createApp(): Promise<INestApplication> {
  const cfg = env();
  const app = await NestFactory.create(AppModule, { logger: process.env.NODE_ENV === 'test' && !process.env.TEST_LOG ? false : ['log', 'warn', 'error'] });
  (app.getHttpAdapter().getInstance() as { disable(k: string): void }).disable('x-powered-by');
  app.use(correlationMiddleware);
  // Only photos, bank statements and lists of families may be larger than the normal 100 kB. Not named jsonParser, or Nest would skip its own parser.
  const large = json({ limit: '2.2mb' });
  app.use(['/v1/me/captures', '/v1/tenant/finance/bank/statements', '/v1/tenant/family-policies'], function largeBody(req: Request, res: Response, next: NextFunction) { large(req, res, next); });
  app.use('/v1/auth', rateLimit({ windowMs: 60_000, max: 60 }));
  app.use('/partner', rateLimit({ windowMs: 60_000, max: 300 }));
  app.use('/v1/public/books', rateLimit({ windowMs: 60_000, max: 30 })); // re-checks every seal, so it is not cheap
  app.use((_req: unknown, res: { setHeader(k: string, v: string): void }, next: () => void) => {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('x-frame-options', 'DENY');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('cache-control', 'no-store');
    next();
  });
  app.enableCors({ origin: cfg.CORS_ORIGIN.split(','), credentials: false, exposedHeaders: ['x-correlation-id'] });
  return app;
}
