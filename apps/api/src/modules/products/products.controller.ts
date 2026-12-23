import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { z } from 'zod';
import { Auth, AuthContext, CorrelationId, RequireTenant, Roles } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { ReplayService } from './replay.service';
import { ProductsService, TRANSITION_NAMES } from './products.service';

const L10n = z.object({ en: z.string().min(1), bn: z.string().optional() });
const createBody = z.object({ definition: z.unknown() });
const cloneBody = z.object({ code: z.string().regex(/^[A-Z0-9_]{3,40}$/), name: L10n.optional() });
const overridesBody = z.object({ overrides: z.record(z.string(), z.unknown()), changeNote: z.string().max(300).optional() });
const definitionBody = z.object({ definition: z.unknown() });
const testBody = z.object({
  name: z.string().min(1).max(120), input: z.record(z.string(), z.unknown()),
  expect: z.object({ status: z.enum(['OK', 'INVALID_INPUT', 'INELIGIBLE', 'RATING_ERROR']).optional(), total: z.number().int().optional(), steps: z.record(z.string(), z.number().int()).optional(), decision: z.enum(['ACCEPT', 'REFER', 'DECLINE']).optional(), violations: z.array(z.string()).optional() }),
});
const quoteBody = z.object({ input: z.record(z.string(), z.unknown()) });
const transitionBody = z.object({ note: z.string().max(500).optional(), regulatoryApprovalRef: z.string().min(3).max(80).optional(), replayId: z.string().uuid().optional() }).default({});
const MAKERS = ['PRODUCT_MANAGER', 'INSURER_ADMIN'] as const;
const READERS = ['PRODUCT_MANAGER', 'INSURER_ADMIN', 'HEAD_OF_UNDERWRITING', 'UNDERWRITER', 'COMPLIANCE', 'EXECUTIVE'] as const;
const uuid = new ParseUUIDPipe();

/** Insurer back-office: product configuration and the maker-checker lifecycle. */
@Controller('v1/tenant')
@RequireTenant()
export class ProductsController {
  constructor(private readonly svc: ProductsService, private readonly replays: ReplayService) {}

  @Get('products') @Roles(...READERS)
  list(@Auth() a: AuthContext) { return this.svc.list(a.tenantId!); }

  @Post('products') @HttpCode(201) @Roles(...MAKERS)
  create(@Auth() a: AuthContext, @CorrelationId() cid: string, @Body(new ZodPipe(createBody)) b: z.infer<typeof createBody>) { return this.svc.create(a, cid, b); }

  @Get('product-versions/:id') @Roles(...READERS)
  get(@Auth() a: AuthContext, @Param('id', uuid) id: string) { return this.svc.getVersion(a.tenantId!, id); }

  @Get('product-versions/:id/wording') @Roles(...READERS)
  wording(@Auth() a: AuthContext, @Param('id', uuid) id: string) { return this.svc.wording(a.tenantId!, id); }

  @Get('product-versions/:id/diff') @Roles(...READERS)
  diff(@Auth() a: AuthContext, @Param('id', uuid) id: string, @Query('against') against?: string) { return this.svc.diff(a.tenantId!, id, against); }

  @Post('product-versions/:id/clone') @HttpCode(201) @Roles(...MAKERS)
  clone(@Auth() a: AuthContext, @CorrelationId() cid: string, @Param('id', uuid) id: string, @Body(new ZodPipe(cloneBody)) b: z.infer<typeof cloneBody>) { return this.svc.clone(a, cid, id, b); }

  @Post('product-versions/:id/revise') @HttpCode(201) @Roles(...MAKERS)
  revise(@Auth() a: AuthContext, @CorrelationId() cid: string, @Param('id', uuid) id: string) { return this.svc.revise(a, cid, id); }

  @Put('product-versions/:id/overrides') @Roles(...MAKERS)
  overrides(@Auth() a: AuthContext, @CorrelationId() cid: string, @Param('id', uuid) id: string, @Body(new ZodPipe(overridesBody)) b: z.infer<typeof overridesBody>) { return this.svc.setOverrides(a, cid, id, b.overrides, b.changeNote); }

  @Put('product-versions/:id/definition') @Roles(...MAKERS)
  definition(@Auth() a: AuthContext, @CorrelationId() cid: string, @Param('id', uuid) id: string, @Body(new ZodPipe(definitionBody)) b: z.infer<typeof definitionBody>) { return this.svc.setDefinition(a, cid, id, b.definition); }

  @Post('product-versions/:id/test-cases') @HttpCode(201) @Roles(...MAKERS)
  addTest(@Auth() a: AuthContext, @CorrelationId() cid: string, @Param('id', uuid) id: string, @Body(new ZodPipe(testBody)) b: z.infer<typeof testBody>) { return this.svc.addTestCase(a, cid, id, b); }

  @Delete('product-versions/:id/test-cases/:tcId') @Roles(...MAKERS)
  delTest(@Auth() a: AuthContext, @CorrelationId() cid: string, @Param('id', uuid) id: string, @Param('tcId', uuid) tcId: string) { return this.svc.deleteTestCase(a, cid, id, tcId); }

  @Post('product-versions/:id/run-tests') @HttpCode(200) @Roles(...READERS)
  run(@Auth() a: AuthContext, @Param('id', uuid) id: string) { return this.svc.runTests(a.tenantId!, id); }

  @Post('product-versions/:id/preview-quote') @HttpCode(200) @Roles(...READERS)
  preview(@Auth() a: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(quoteBody)) b: z.infer<typeof quoteBody>) { return this.svc.previewQuote(a.tenantId!, id, b.input); }

  @Get('product-versions/:id/replays') @Roles(...READERS)
  replayList(@Auth() a: AuthContext, @Param('id', uuid) id: string) { return this.replays.list(a.tenantId!, id); }

  /** Reads our own customers' history, so only people who may see it can run it. Before the catch-all route below. */
  @Post('product-versions/:id/replay') @HttpCode(200) @Roles(...READERS)
  replay(@Auth() a: AuthContext, @CorrelationId() cid: string, @Param('id', uuid) id: string) { return this.replays.run(a, cid, id); }

  @Post('product-versions/:id/:transition') @HttpCode(200) @Roles(...READERS)
  transition(@Auth() a: AuthContext, @CorrelationId() cid: string, @Param('id', uuid) id: string, @Param('transition') t: string, @Body(new ZodPipe(transitionBody)) b: z.infer<typeof transitionBody>) {
    if (!TRANSITION_NAMES.includes(t)) { return this.svc.transition(a, cid, id, '__unknown__', b); }
    return this.svc.transition(a, cid, id, t, b);
  }
}
