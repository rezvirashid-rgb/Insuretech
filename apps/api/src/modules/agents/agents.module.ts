import { Module } from '@nestjs/common';
import { ProductsModule } from '../products/products.module';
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
import { AgentRuntime } from './runtime.service';
import { ToolRegistry } from './tools';

@Module({
  imports: [ClaimsModule, ProductsModule],
  controllers: [AgentsController, BillReadingController, CoverQuestionController, QuoteQuestionController, AssistantController, ConversationController, InboxController, HospitalAdmissionController],
  providers: [{ provide: AiPort, useFactory: () => createAi(process.env) }, ToolRegistry, AgentRuntime, AgentsService, DocumentReaderService, PolicyExplainerService,
    AdviserDesk, ConciergeDesk, PartnerDesk, ConversationService, AssistantService, AdmissionService, ExaminerService],
  exports: [AgentRuntime],
})
export class AgentsModule {}
