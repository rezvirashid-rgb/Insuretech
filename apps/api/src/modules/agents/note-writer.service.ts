import { Injectable } from '@nestjs/common';
import { ClockService } from '../../platform/clock/clock.service';
import type { AuthContext } from '../../platform/http/auth-context';
import { PrismaService, type Tx } from '../../platform/prisma/prisma.service';
import { AgentRuntime } from './runtime.service';
import { noteRequest, verifyNote, type Fact, type Note, type NotePurpose } from './skills/note';

export interface NoteOrder { agentCode: string; subject: { type: string; id: string }; purpose: NotePurpose; about: string; must: string[]; facts: Fact[]; background?: string }
export type NoteResult = { status: 'DRAFTED'; note: Note; runId: string } | { status: 'BLOCKED'; blockReason?: string };

/** Notes and letters for the finance and control agents: the model writes the words, our code puts in every figure. */
@Injectable()
export class NoteWriter {
  constructor(private readonly prisma: PrismaService, private readonly runtime: AgentRuntime, private readonly clock: ClockService) {}

  /** `save` runs in the same transaction as the record of the draft, so a blocked agent leaves nothing behind. */
  async write(a: AuthContext, cid: string, o: NoteOrder, save: (tx: Tx, text: string, runId: string) => Promise<unknown>): Promise<NoteResult> {
    const tenantId = a.tenantId!, now = await this.clock.now(tenantId), facts = o.facts.map((f) => ({ ...f, hint: f.hint || undefined }));
    const { runId, value: note } = await this.runtime.think({ agentCode: o.agentCode, tenantId, userId: a.userId, subject: o.subject, cid }, noteRequest({ purpose: o.purpose, about: o.about, must: o.must, facts }, o.background), (f) => {
      const n = verifyNote(f, facts, o.must);
      if (!n.text) throw new Error('Nothing usable was written');
      // A figure the note must have but the writer left out is added by us, so a note can be clumsy but never silent.
      const text = [n.text, ...n.missing.map((k) => facts.find((x) => x.key === k)!).map((x) => `${x.label}: ${x.value}.`)].join(' ');
      return { value: { ...n, text }, confidence: 1 - (n.dropped + n.missing.length) / (f.sentences.length + o.must.length || 1) };
    });
    return this.prisma.withTenant(tenantId, async (tx) => {
      const act = await this.runtime.act(tx, { tenantId, agentCode: o.agentCode, runId, tool: 'draft_note', input: { purpose: o.purpose, text: note.text }, subject: o.subject, cid, now });
      if (act.status !== 'DRAFTED') return { status: 'BLOCKED', blockReason: act.blockReason };
      await save(tx, note.text, runId);
      return { status: 'DRAFTED', note, runId };
    });
  }
}
