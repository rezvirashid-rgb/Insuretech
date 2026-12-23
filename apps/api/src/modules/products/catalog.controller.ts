import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import { Auth, AuthContext } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { CatalogService } from './catalog.service';

const LINES = ['HEALTH', 'MOTOR', 'LIFE', 'CLIMATE'] as const;
const quoteBody = z.object({ line: z.enum(LINES), input: z.record(z.string(), z.unknown()) });
const lineOf = (l?: string) => { if (l && !(LINES as readonly string[]).includes(l)) throw new BadRequestException('line must be HEALTH, MOTOR or LIFE'); return l; };

/** Any authenticated user (customer, agent, broker, bank RM) can browse and compare live products. */
@Controller('v1/catalog')
export class CatalogController {
  constructor(private readonly svc: CatalogService) {}

  @Get('products') products(@Query('line') line?: string) { return this.svc.products(lineOf(line)); }
  @Get('inputs') inputs(@Query('line') line?: string) { return this.svc.inputs(lineOf(line) ?? 'HEALTH'); }

  @Get('products/:versionId/wording') wording(@Param('versionId', new ParseUUIDPipe()) id: string) { return this.svc.productWording(id); }
  @Get('quotes/:id') summary(@Param('id', new ParseUUIDPipe()) id: string) { return this.svc.summary(id); }
  @Get('quotes/:id/wording') quoteWording(@Param('id', new ParseUUIDPipe()) id: string) { return this.svc.quoteWording(id); }

  @Post('quotes') @HttpCode(200)
  quotes(@Auth() a: AuthContext, @Body(new ZodPipe(quoteBody)) b: z.infer<typeof quoteBody>) { return this.svc.quote(b.line, b.input, a.userId); }
}
