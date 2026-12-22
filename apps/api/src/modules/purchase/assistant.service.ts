import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../../platform/prisma/prisma.service';
import { CatalogService } from '../products/catalog.service';

/**
 * Sales assistant (POC: deterministic mock behind the AiPort contract; a Claude adapter replaces it later).
 * Grounded by construction: it can only describe products and premiums returned by the quote API,
 * never invent them, and it hands off to a human for anything it cannot answer.
 */
const BN = /[ঀ-৿]/;
const num = (s: string) => Number(s.replace(/[,\s]/g, ''));
const toEn = (s: string) => s.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));

export interface AssistantReply { reply: string; line: string | null; quotes: { quoteId: string; productName: string; insurer: string; total: number }[]; handoff: boolean; missing: string[] }

@Injectable()
export class AssistantService {
  constructor(private readonly catalog: CatalogService, private readonly prisma: PrismaService) {}

  async chat(userId: string, message: string): Promise<AssistantReply> {
    const bn = BN.test(message);
    const m = toEn(message).toLowerCase();
    const line = /health|hospital|medical|হেলথ|স্বাস্থ্য|হাসপাতাল/.test(m) ? 'HEALTH' : /motor|car|vehicle|bike|গাড়ি|মোটর/.test(m) ? 'MOTOR' : /life|term|জীবন|লাইফ/.test(m) ? 'LIFE' : null;
    const t = (en: string, b: string) => (bn ? b : en);
    let out: AssistantReply;
    if (!line) {
      out = { reply: t('I can help with Health, Motor or Life insurance. Which one are you looking for?', 'আমি স্বাস্থ্য, মোটর বা জীবন বীমায় সাহায্য করতে পারি। কোনটি দরকার?'), line: null, quotes: [], handoff: false, missing: ['line'] };
    } else {
      const age = m.match(/(\d{2})\s*(?:years|yrs|year|বছর|y\b)/)?.[1] ?? m.match(/\bage\s*(\d{2})\b/)?.[1];
      const lakh = m.match(/([\d.,]+)\s*(?:lakh|lac|লাখ)/)?.[1];
      const cc = m.match(/(\d{3,4})\s*cc/)?.[1];
      const input: Record<string, unknown> = {};
      const missing: string[] = [];
      if (line === 'HEALTH') {
        if (age) input.age = num(age); else missing.push('age');
        input.plan = /gold/.test(m) ? 'GOLD' : /basic/.test(m) ? 'BASIC' : 'SILVER';
        if (/smok/.test(m)) input.smoker = true;
      } else if (line === 'MOTOR') {
        if (cc) input.engineCc = num(cc); else missing.push('engine size in cc');
        if (lakh) input.vehicleValue = Math.round(num(lakh) * 100000 * 100); else missing.push('vehicle value in lakh');
        input.vehicleAgeYears = Number(m.match(/(\d{1,2})\s*(?:year old|yr old|years old)/)?.[1] ?? 3);
        input.vehicleClass = /bike|motorcycle/.test(m) ? 'MOTORBIKE' : 'CAR';
      } else {
        if (age) input.age = num(age); else missing.push('age');
        if (lakh) input.sumAssured = Math.round(num(lakh) * 100000 * 100); else missing.push('cover amount in lakh');
        input.termYears = Number(m.match(/(\d{1,2})\s*(?:year term|years term|yr term)/)?.[1] ?? 20);
      }
      if (missing.length) {
        out = { reply: t(`To compare ${line.toLowerCase()} plans I need: ${missing.join(', ')}.`, `তুলনা করতে আমার প্রয়োজন: ${missing.join(', ')}।`), line, quotes: [], handoff: false, missing };
      } else {
        const results = (await this.catalog.quote(line, input, userId)) as any[];
        const ok = results.filter((r) => r.status === 'OK' && r.premium).slice(0, 3);
        if (!ok.length) out = { reply: t('I could not find a matching product. I can connect you with a human adviser.', 'কোনো মানানসই পণ্য পাইনি। আমি একজন পরামর্শদাতার সাথে যুক্ত করতে পারি।'), line, quotes: [], handoff: true, missing: [] };
        else {
          const lines = ok.map((r, i) => `${i + 1}. ${r.name.en} (${r.insurer.name}): Tk ${(r.premium.total / 100).toLocaleString('en-US')}`);
          out = {
            reply: t(`Here are matching plans from our live catalogue:\n${lines.join('\n')}\nRates are illustrative. A human adviser makes any underwriting decision.`, `আমাদের তালিকা থেকে মানানসই প্ল্যান:\n${lines.join('\n')}\nহার দৃষ্টান্তমূলক। আন্ডাররাইটিং সিদ্ধান্ত মানুষই নেয়।`),
            line, quotes: ok.map((r) => ({ quoteId: r.quoteId, productName: r.name.en, insurer: r.insurer.name, total: r.premium.total })), handoff: false, missing: [],
          };
        }
      }
    }
    await this.prisma.withSystem('ai log', (tx) => tx.agentRun.create({ data: { userId, agentCode: 'sales_assistant', status: 'OK', provider: 'mock-deterministic', promptVersion: 'sales-v1', inputHash: createHash('sha256').update(message).digest('hex'), output: out as never } }));
    return out;
  }
}
