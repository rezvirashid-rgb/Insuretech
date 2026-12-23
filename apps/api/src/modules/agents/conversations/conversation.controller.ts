import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, CorrelationId, RequireTenant, Roles, type AuthContext } from '../../../platform/http/auth-context';
import { ZodPipe } from '../../../platform/http/zod.pipe';
import { AdmissionService } from '../admission.service';
import { ExaminerService } from '../examiner.service';
import { AssistantService } from './assistant.service';
import { ConversationService } from './conversation.service';

const uuid = new ParseUUIDPipe();
const text = z.string().trim().min(1).max(500);
const chat = z.object({ message: text, conversationId: z.string().uuid().optional() });
const start = z.object({ agent: z.enum(['adviser', 'claim_concierge', 'partner_desk']), message: text, insurer: z.string().max(20).optional() });
const say = z.object({ message: text });
const reply = z.object({ text: z.string().trim().min(1).max(1000) });
const why = z.object({ reason: z.string().min(3).max(300) });
const admit = z.object({ ecardToken: z.string().min(8).max(64), externalRef: z.string().trim().min(1).max(60), reason: z.string().trim().min(2).max(200), admittedAt: z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Not a date').transform((s) => new Date(s)).optional() });

@Controller('v1/assistant')
export class AssistantController {
  constructor(private readonly svc: AssistantService) {}
  @Post('chat') @HttpCode(200)
  chat(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(chat)) b: z.infer<typeof chat>) { return this.svc.chat(a, c, b.message, b.conversationId); }
}

@Controller('v1/conversations')
export class ConversationController {
  constructor(private readonly svc: ConversationService) {}
  @Get() list(@Auth() a: AuthContext) { return this.svc.list(a); }
  @Post() @HttpCode(201) start(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(start)) b: z.infer<typeof start>) { return this.svc.start(a, c, b); }
  @Get(':id') one(@Auth() a: AuthContext, @Param('id', uuid) id: string) { return this.svc.one(a, id); }
  @Post(':id/messages') @HttpCode(200) say(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(say)) b: z.infer<typeof say>) { return this.svc.say(a, c, id, b.message); }
  @Post(':id/person') @HttpCode(200) person(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string) { return this.svc.askPerson(a, c, id); }
}

const STAFF = ['CLAIMS_OFFICER', 'CLAIMS_MANAGER'] as const;
@Controller('v1/tenant')
@RequireTenant()
export class InboxController {
  constructor(private readonly svc: ConversationService, private readonly admissions: AdmissionService, private readonly examiner: ExaminerService) {}
  @Get('inbox') @Roles(...STAFF, 'PRODUCT_MANAGER', 'INSURER_ADMIN') inbox(@Auth() a: AuthContext) { return this.svc.inbox(a); }
  @Post('inbox/:id/reply') @HttpCode(200) @Roles(...STAFF, 'PRODUCT_MANAGER', 'INSURER_ADMIN')
  reply(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(reply)) b: z.infer<typeof reply>) { return this.svc.reply(a, c, id, b.text); }
  @Post('inbox/:id/give-back') @HttpCode(200) @Roles(...STAFF, 'PRODUCT_MANAGER', 'INSURER_ADMIN')
  back(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string) { return this.svc.giveBack(a, c, id); }

  @Get('admissions') @Roles(...STAFF) waiting(@Auth() a: AuthContext) { return this.admissions.waiting(a.tenantId!); }
  @Post('admissions/:id/open') @HttpCode(200) @Roles(...STAFF) open(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string) { return this.admissions.openByHand(a, c, id); }
  @Post('admissions/:id/close') @HttpCode(200) @Roles(...STAFF)
  close(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(why)) b: z.infer<typeof why>) { return this.admissions.close(a, c, id, b.reason); }

  @Post('claims/:id/examine') @HttpCode(200) @Roles(...STAFF) examine(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string) { return this.examiner.examine(a, c, id); }
  @Get('claims/:id/assessment') @Roles(...STAFF, 'EXECUTIVE', 'COMPLIANCE') latest(@Auth() a: AuthContext, @Param('id', uuid) id: string) { return this.examiner.latest(a.tenantId!, id); }
  @Post('letters/:id/send') @HttpCode(200) @Roles(...STAFF) send(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string) { return this.examiner.finishLetter(a, c, id, true); }
  @Post('letters/:id/discard') @HttpCode(200) @Roles(...STAFF) discard(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string) { return this.examiner.finishLetter(a, c, id, false); }
}

@Controller('v1/hospital')
export class HospitalAdmissionController {
  constructor(private readonly admissions: AdmissionService, private readonly examiner: ExaminerService) {}
  @Post('admissions') @HttpCode(201) @Roles('HOSPITAL_DESK')
  admit(@Auth() a: AuthContext, @CorrelationId() c: string, @Body(new ZodPipe(admit)) b: z.output<typeof admit>) { return this.admissions.admit(a, c, b); }
  @Get('admissions') @Roles('HOSPITAL_DESK') list(@Auth() a: AuthContext) { return this.admissions.hospitalList(a); }
  @Get('letters') @Roles('HOSPITAL_DESK') letters(@Auth() a: AuthContext) { return this.examiner.hospitalLetters(a); }
}
