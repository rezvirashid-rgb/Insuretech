import { Injectable } from '@nestjs/common';
import type { AuthContext } from '../../../platform/http/auth-context';
import { ConversationService } from './conversation.service';

/** The shop's chat box: one call in, one answer out. Behind it is the same conversation as everywhere else. */
@Injectable()
export class AssistantService {
  constructor(private readonly talk: ConversationService) {}
  async chat(a: AuthContext, cid: string, message: string, conversationId?: string) {
    const c = conversationId ? await this.talk.say(a, cid, conversationId, message) : await this.talk.start(a, cid, { agent: 'adviser', message });
    const last = c.messages[c.messages.length - 1], d = last.author === 'AGENT' ? last.data as { line?: string; quotes?: unknown[]; missing?: string[] } : {};
    return { conversationId: c.id, reply: last.author === 'AGENT' ? last.text : c.notice, line: d.line ?? null, quotes: d.quotes ?? [], missing: d.missing ?? [], handoff: c.status !== 'OPEN', disclosure: c.disclosure };
  }
}
