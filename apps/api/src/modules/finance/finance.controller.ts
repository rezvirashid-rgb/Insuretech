import { Body, Controller, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { env } from '../../platform/env';
import { Auth, CorrelationId, RequireTenant, Roles, type AuthContext } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { SETTING_KEYS } from '../ledger/settings';
import { AccountsService } from './accounts.service';
import { BankService } from './bank.service';
import { CloseService } from './close.service';
import { JournalService } from './journal.service';
import { SettingsService } from './settings.service';

const uuid = new ParseUUIDPipe();
const READERS = ['FINANCE_MAKER', 'FINANCE_CHECKER', 'EXECUTIVE', 'COMPLIANCE', 'INSURER_ADMIN'] as const;
export const monthKey = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/, 'A month looks like 2026-01');
const month = new ZodPipe(monthKey);
const note = z.object({ note: z.string().trim().min(3).max(500) });
const decide = note.extend({ accept: z.boolean() });
const range = z.object({ from: monthKey, to: monthKey });
const at = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Not a date').transform((s) => new Date(s));
const paisa = z.number().int().min(0).max(1e13);
const journal = z.object({ forDate: at, reason: z.string().trim().min(5).max(200), lines: z.array(z.object({ account: z.string().max(10), debitPaisa: paisa.default(0), creditPaisa: paisa.default(0) })).min(2).max(20), bankLineId: z.string().uuid().optional(), entryIds: z.array(z.string().uuid()).max(100).optional() });
const statement = z.object({ account: z.enum(['BANK', 'BKASH', 'NAGAD', 'ROCKET', 'CARD']), fileName: z.string().trim().min(1).max(200), csv: z.string().max(2_000_000) });
const match = z.object({ entryIds: z.array(z.string().uuid()).min(1).max(100), reason: z.string().trim().min(3).max(300) });
const setting = z.object({ key: z.enum(SETTING_KEYS), value: z.unknown(), effectiveFrom: at, reason: z.string().trim().min(5).max(500) });

const longNote = z.object({ text: z.string().trim().min(3).max(4000) });

@Controller('v1/tenant/finance')
@RequireTenant()
export class FinanceController {
  constructor(private readonly closing: CloseService, private readonly accounts: AccountsService, private readonly journals: JournalService, private readonly bank: BankService, private readonly settings: SettingsService) {}

  // ---- month close ----
  @Get('periods') @Roles(...READERS) periods(@Auth() a: AuthContext) { return this.closing.overview(a.tenantId!); }
  @Get('periods/:month/preview') @Roles('FINANCE_MAKER', 'FINANCE_CHECKER') preview(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('month', month) m: string) { return this.closing.preview(a.tenantId!, m, c); }
  @Post('periods/:month/prepare') @HttpCode(200) @Roles('FINANCE_MAKER') prepare(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('month', month) m: string) { return this.closing.prepare(a, c, m); }
  @Post('periods/:month/note') @HttpCode(200) @Roles('FINANCE_MAKER', 'FINANCE_CHECKER') periodNote(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('month', month) m: string, @Body(new ZodPipe(longNote)) b: z.infer<typeof longNote>) { return this.closing.note(a, c, m, b.text); }
  @Post('periods/:month/close') @HttpCode(200) @Roles('FINANCE_CHECKER') close(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('month', month) m: string, @Body(new ZodPipe(note)) b: z.infer<typeof note>) { return this.closing.close(a, c, m, b.note); }

  // ---- management accounts ----
  @Get('result') @Roles(...READERS) result(@Auth() a: AuthContext, @Query(new ZodPipe(range)) q: z.infer<typeof range>) { return this.accounts.result(a.tenantId!, q.from, q.to); }
  @Get('balance/:month') @Roles(...READERS) balance(@Auth() a: AuthContext, @Param('month', month) m: string) { return this.accounts.balance(a.tenantId!, m); }

  // ---- journals ----
  @Get('journals') @Roles(...READERS) journalList(@Auth() a: AuthContext) { return this.journals.list(a.tenantId!); }
  @Post('journals') @HttpCode(201) @Roles('FINANCE_MAKER') propose(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(journal)) b: z.output<typeof journal>) { return this.journals.propose(a, c, b); }
  @Post('journals/:id/decide') @HttpCode(200) @Roles('FINANCE_CHECKER') decideJournal(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(decide)) b: z.infer<typeof decide>) { return this.journals.decide(a, c, id, b.accept, b.note); }

  // ---- bank ----
  @Get('bank') @Roles(...READERS) bankView(@Auth() a: AuthContext) { return this.bank.overview(a.tenantId!); }
  @Get('bank/free-entries') @Roles('FINANCE_MAKER', 'FINANCE_CHECKER') free(@Auth() a: AuthContext) { return this.bank.free(a.tenantId!); }
  @Get('bank/sample') @Roles('FINANCE_MAKER') sample(@Auth() a: AuthContext) { if (!env().DEMO_MODE) throw new NotFoundException(); return this.bank.sample(a.tenantId!); }
  @Post('bank/statements') @HttpCode(201) @Roles('FINANCE_MAKER') import(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(statement)) b: z.infer<typeof statement>) { return this.bank.import(a, c, b); }
  @Post('bank/lines/:id/match') @HttpCode(200) @Roles('FINANCE_MAKER', 'FINANCE_CHECKER') match(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(match)) b: z.infer<typeof match>) { return this.bank.match(a, c, id, b.entryIds, b.reason); }

  // ---- rules with a start date ----
  @Get('settings') @Roles(...READERS) settingList(@Auth() a: AuthContext) { return this.settings.list(a.tenantId!); }
  @Post('settings') @HttpCode(201) @Roles('FINANCE_MAKER', 'FINANCE_CHECKER', 'COMPLIANCE') proposeSetting(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(setting)) b: z.output<typeof setting>) { return this.settings.propose(a, c, b); }
  @Post('settings/:id/decide') @HttpCode(200) @Roles('EXECUTIVE') decideSetting(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(decide)) b: z.infer<typeof decide>) { return this.settings.decide(a, c, id, b.accept, b.note); }
}
