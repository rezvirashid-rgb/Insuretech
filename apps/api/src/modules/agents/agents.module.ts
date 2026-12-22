import { Module } from '@nestjs/common';
import { ClaimsModule } from '../claims/claims.module';
import { AgentsController, BillReadingController, CoverQuestionController } from './agents.controller';
import { AgentsService } from './agents.service';
import { AiPort } from './ai/ai.port';
import { createAi } from './ai/provider';
import { DocumentReaderService } from './document-reader.service';
import { PolicyExplainerService } from './policy-explainer.service';
import { AgentRuntime } from './runtime.service';
import { ToolRegistry } from './tools';

@Module({
  imports: [ClaimsModule],
  controllers: [AgentsController, BillReadingController, CoverQuestionController],
  providers: [{ provide: AiPort, useFactory: () => createAi(process.env) }, ToolRegistry, AgentRuntime, AgentsService, DocumentReaderService, PolicyExplainerService],
  exports: [AgentRuntime],
})
export class AgentsModule {}
