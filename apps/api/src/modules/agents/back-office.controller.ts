import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, CorrelationId, RequireTenant, Roles, type AuthContext } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { AccountantService } from './accountant.service';
import { ChallengerService } from './challenger.service';
import { DesignerService } from './designer.service';
import { ReservingService } from './reserving.service';
import { WatcherService } from './watcher.service';

const uuid = new ParseUUIDPipe(), month = new ZodPipe(z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, 'A month looks like 2026-01'));
const idea = z.object({ idea: z.string().trim().min(10).max(500) });
const circular = z.object({ title: z.string().trim().min(3).max(200), text: z.string().trim().min(20).max(30_000) });
const note = z.object({ note: z.string().trim().min(3).max(500) });
const CONTROL = ['EXECUTIVE', 'COMPLIANCE', 'INSURER_ADMIN', 'CLAIMS_MANAGER', 'FINANCE_CHECKER', 'FINANCE_MAKER', 'PRODUCT_MANAGER', 'HEAD_OF_UNDERWRITING'] as const;

/** The buttons for the finance and control agents. Each one prepares something that a person then decides about. */
@Controller('v1/tenant')
@RequireTenant()
export class BackOfficeController {
  constructor(private readonly accountant: AccountantService, private readonly reserving: ReservingService, private readonly designer: DesignerService, private readonly watcher: WatcherService, private readonly challenger: ChallengerService) {}
  @Post('finance/bank/read-unclear') @HttpCode(200) @Roles('FINANCE_MAKER', 'FINANCE_CHECKER') readBank(@Auth() a: AuthContext, @CorrelationId() c: string) { return this.accountant.readBank(a, c); }
  @Post('finance/periods/:month/draft-note') @HttpCode(200) @Roles('FINANCE_MAKER', 'FINANCE_CHECKER') monthNote(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('month', month) m: string) { return this.accountant.monthNote(a, c, m); }
  @Post('claims/:id/suggest-reserve') @HttpCode(200) @Roles('CLAIMS_MANAGER') suggest(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string) { return this.reserving.suggest(a, c, id); }
  @Get('claims/:id/reserve-advice') @Roles('CLAIMS_MANAGER', 'CLAIMS_OFFICER', 'FINANCE_CHECKER', 'EXECUTIVE') advice(@Auth() a: AuthContext, @Param('id', uuid) id: string) { return this.reserving.latest(a.tenantId!, id); }
  @Post('reinsurance/statements/:id/draft-letter') @HttpCode(200) @Roles('FINANCE_MAKER', 'FINANCE_CHECKER') letter(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string) { return this.reserving.letter(a, c, id); }
  @Post('product-ideas') @HttpCode(201) @Roles('PRODUCT_MANAGER', 'INSURER_ADMIN') idea(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(idea)) b: z.infer<typeof idea>) { return this.designer.draft(a, c, b.idea); }
  @Post('compliance/explain') @HttpCode(200) @Roles('COMPLIANCE') explain(@Auth() a: AuthContext, @CorrelationId() c: string) { return this.watcher.explain(a, c); }
  @Post('compliance/circulars') @HttpCode(200) @Roles('COMPLIANCE') circular(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(circular)) b: z.infer<typeof circular>) { return this.watcher.readCircular(a, c, b); }
  @Get('compliance/circulars') @Roles('COMPLIANCE', 'EXECUTIVE', 'INSURER_ADMIN') circulars(@Auth() a: AuthContext) { return this.watcher.circulars(a.tenantId!); }
  @Post('returns/:id/draft-notes') @HttpCode(200) @Roles('COMPLIANCE') returnNotes(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string) { return this.watcher.returnNotes(a, c, id); }
  @Get('agents/challenges') @Roles(...CONTROL) challenges(@Auth() a: AuthContext) { return this.challenger.list(a.tenantId!); }
  @Post('agents/challenges/run') @HttpCode(200) @Roles('COMPLIANCE', 'EXECUTIVE') challenge(@Auth() a: AuthContext, @CorrelationId() c: string) { return this.challenger.run(a.tenantId!, c, a.userId); }
  @Post('agents/challenges/:id/review') @HttpCode(200) @Roles(...CONTROL) review(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(note)) b: z.infer<typeof note>) { return this.challenger.review(a, c, id, b); }
}
