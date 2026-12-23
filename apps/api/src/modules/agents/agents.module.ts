import { Module } from '@nestjs/common';
import { ProductsModule } from '../products/products.module';
import { ComplianceModule } from '../compliance/compliance.module';
import { FinanceModule } from '../finance/finance.module';
import { ReinsuranceModule } from '../reinsurance/reinsurance.module';
import { ClaimsModule } from '../claims/claims.module';
import { AgentsController, BillReadingController, CoverQuestionController, QuoteQuestionController } from './agents.controller';
import { AgentsService } from './agents.service';
import { AdmissionService } from './admission.service';
import { AiPort } from './ai/ai.port';
import { createAi } from './ai/provider';
import { AdviserDesk } from './conversations/adviser.desk';
import { AssistantService } from './conversations/assistant.service';
import { ConciergeDesk } from './conversations/concierge.desk';
import { AssistantController, ConversationController, HospitalAdmissionController, InboxController } from './conversations/conversation.controller';
import { ConversationService } from './conversations/conversation.service';
import { PartnerDesk } from './conversations/partner.desk';
import { DocumentReaderService } from './document-reader.service';
import { ExaminerService } from './examiner.service';
import { PolicyExplainerService } from './policy-explainer.service';
import { AccountantService } from './accountant.service';
import { BackOfficeController } from './back-office.controller';
import { ChallengerService } from './challenger.service';
import { DesignerService } from './designer.service';
import { NoteWriter } from './note-writer.service';
import { ReservingService } from './reserving.service';
import { WatcherService } from './watcher.service';
import { AgentRuntime } from './runtime.service';
import { ToolRegistry } from './tools';
import { SpeechPort } from '../../adapters/speech/speech.port';
import { MockSpeechAdapter } from '../../adapters/speech/mock-speech.adapter';
import { DemoPhoneController, PhoneController } from './voice/voice.controller';
import { VoiceService } from './voice/voice.service';

@Module({
  imports: [ClaimsModule, ProductsModule, FinanceModule, ReinsuranceModule, ComplianceModule],
  controllers: [AgentsController, BillReadingController, CoverQuestionController, QuoteQuestionController, AssistantController, ConversationController, InboxController, HospitalAdmissionController, BackOfficeController, DemoPhoneController, PhoneController],
  providers: [{ provide: AiPort, useFactory: () => createAi(process.env) }, ToolRegistry, AgentRuntime, AgentsService, DocumentReaderService, PolicyExplainerService,
    AdviserDesk, ConciergeDesk, PartnerDesk, ConversationService, AssistantService, AdmissionService, ExaminerService,
    { provide: SpeechPort, useClass: MockSpeechAdapter }, VoiceService, NoteWriter, AccountantService, ReservingService, DesignerService, WatcherService, ChallengerService],
  exports: [AgentRuntime, ChallengerService],
})
export class AgentsModule {}
