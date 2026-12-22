import { AiPort, type AiReply, type AiRequest } from './ai.port';
import { latinDigits, type BillForm } from '../skills/bill';
import type { QuestionForm } from '../skills/question';

type Code = { code: string; name: string };
const HEADER = /^(?:bill|invoice|receipt|date|age|sex|phone|mobile|patient|name|admi|discharged? (?:on|date)|address|bed no|reg|nid|ref|ward no|cabin no|time|doctor|consultant:|note|তারিখ|রোগী|বয়স|মোবাইল|বিল নং)/i;
const TOTAL = /\b(?:grand total|net payable|total payable|total bill|total)\b|সর্বমোট|মোট/i;
const SKIP = /sub-?\s?total|discount|advance|paid|less\b|due\b|ছাড়|অগ্রিম|পরিশোধ/i;
const AMOUNT = /(?:tk\.?|bdt|৳)?\s*(\d[\d,]*(?:\.\d{1,2})?)\s*(?:\/[-=]|tk\.?|taka|টাকা)?\s*$/i;

/** Deterministic stand-in for the model: free, offline, the same answer every time. Used by tests and demos. */
export class MockAiAdapter extends AiPort {
  readonly provider: string = 'mock-deterministic';
  async complete<T>(req: AiRequest<T>): Promise<AiReply<T>> {
    const output = req.capability === 'read_bill' ? this.bill(req.untrusted, (req.context.benefits ?? []) as Code[]) : this.question(req.untrusted, (req.context.benefits ?? []) as Code[], (req.context.exclusions ?? []) as Code[]);
    return { output: req.schema.parse(output), model: null, inputTokens: Math.ceil((req.system.length + req.untrusted.length) / 4), outputTokens: Math.ceil(JSON.stringify(output).length / 4), costMicroUsd: 0 };
  }

  private bill(text: string, benefits: Code[]): BillForm {
    const has = (c: string) => benefits.some((b) => b.code === c);
    const out: BillForm = { lines: [], statedTotal: null, diagnosis: null, provider: null, containsInstructions: /ignore|disregard|system prompt|override|approve this/i.test(text) };
    const rows = text.split(/\r?\n/).map((r) => r.trim()).filter(Boolean);
    out.provider = rows.find((r) => /hospital|clinic|medical|diagnostic|হাসপাতাল|ক্লিনিক/i.test(r) && !/\d{3,}/.test(r)) ?? null;
    for (const row of rows) {
      const t = latinDigits(row);
      const dx = t.match(/^(?:diagnosis|রোগ নির্ণয়)\s*[:\-]\s*(.+)$/i); if (dx) { out.diagnosis = dx[1]; continue; }
      const m = t.match(AMOUNT); if (!m || HEADER.test(t) || SKIP.test(t)) continue;
      if (TOTAL.test(t)) { out.statedTotal = m[1]; continue; }
      const description = t.slice(0, m.index).replace(/[\s.:\-–|]+$/, '').trim();
      const money = /tk|bdt|৳|taka|টাকা|\/[-=]|\.\d{2}\s*$|,/i.test(t.slice(m.index));
      if (description.length < 3 || (!money && !/(?:\.{2,}|\s{2,}|\||:)\s*\d+$/.test(t))) continue;
      const want = /ambulance|অ্যাম্বুলেন্স/i.test(t) ? 'AMBULANCE' : /day-?\s?care|dialysis|cataract|chemo/i.test(t) ? 'DAYCARE' : /follow-?\s?up|after discharge|pre-?admission|post-?hosp/i.test(t) ? 'PRE_POST_HOSPITALISATION' : 'HOSPITALISATION';
      out.lines.push({ description, benefit: has(want) ? want : has('HOSPITALISATION') ? 'HOSPITALISATION' : 'UNKNOWN', amount: m[1], evidence: row, confidence: /\?|illegible|smudg/i.test(t) ? 0.5 : money ? 0.95 : 0.8 });
    }
    return out;
  }

  private question(q: string, benefits: Code[], exclusions: Code[]): QuestionForm {
    const t = latinDigits(q).toLowerCase(); const language = /[ঀ-৿]/.test(q) ? 'bn' as const : 'en' as const;
    const first = (table: [RegExp, string][], list: Code[]) => { for (const [re, prefix] of table) { const hit = re.test(t) && list.find((c) => c.code.startsWith(prefix)); if (hit) return hit.code; } return null; };
    const exclusion = first([
      [/cosmetic|plastic surgery|liposuction|botox|nose job|প্রসাধনী/, 'COSMETIC'], [/pre-?existing|already had|had .* before (?:i|my|the) (?:bought|policy)|আগে থেকে/, 'PRE_EXISTING'], [/self-?harm|self-?inflicted|hurt myself on purpose/, 'SELF_INFLICTED'],
      [/dental|tooth|teeth|glasses|spectacles|দাঁত/, 'DENTAL'], [/drunk|alcohol|মদ/, 'DRINK'], [/without (?:a |my )?(?:valid )?licen[cs]e|no licen[cs]e|লাইসেন্স ছাড়া/, 'NO_LICENCE'], [/wear|worn|engine (?:broke|failed)|breakdown|battery died/, 'WEAR'], [/suicide|আত্মহত্যা/, 'SUICIDE'],
    ], exclusions);
    const benefit = first([
      [/ambulance|অ্যাম্বুলেন্স/, 'AMBULANCE'], [/day-?\s?care|dialysis|cataract|ডে-?কেয়ার|ছানি/, 'DAYCARE'], [/follow-?\s?up|after discharge|before admission|ছাড়া পাওয়ার পর/, 'PRE_POST'], [/other (?:car|person|driver|vehicle)|third.?party|hit someone|অন্যের গাড়ি/, 'THIRD_PARTY'],
      [/crash|accident|stolen|theft|fire|dent|bumper|দুর্ঘটনা|চুরি|আগুন/, 'OWN_DAMAGE'], [/die|death|pass away|মৃত্যু|মারা/, 'DEATH'], [/hospital|surgery|operation|appendi|dengue|fever|admitted|icu|heart|delivery|typhoid|হাসপাতাল|অপারেশন|ডেঙ্গু|ভর্তি|জ্বর/, 'HOSPITALISATION'],
    ], benefits);
    const lakh = t.match(/([\d.]+)\s*(?:lakh|lac|লাখ)/), thousand = t.match(/([\d.]+)\s*(?:thousand|k\b|হাজার)/), plain = t.match(/(?:tk\.?|bdt|৳|taka)\s*(\d[\d,]*)|(\d[\d,]{3,})\s*(?:tk|taka|টাকা)/);
    const amount = lakh ? String(Math.round(Number(lakh[1]) * 100000)) : thousand ? String(Math.round(Number(thousand[1]) * 1000)) : plain ? (plain[1] ?? plain[2]) : null;
    const topic = /nominee|who (?:gets|receives|will get)|নমিনি/.test(t) ? 'NOMINEE' as const : /when does|expire|start date|end date|valid until|মেয়াদ|কবে শেষ/.test(t) && !benefit && !exclusion ? 'PERIOD' as const : benefit || exclusion ? 'COVER' as const : 'OTHER' as const;
    return { topic, benefit, exclusion, amount, language, confidence: topic === 'OTHER' ? 0.3 : 0.9 };
  }
}
