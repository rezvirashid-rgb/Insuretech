import { backOffice } from './mock.back-office';
import { AiPort, type AiReply, type AiRequest } from './ai.port';
import { latinDigits, type BillForm } from '../skills/bill';
import type { PriceItem, PricesForm } from '../skills/prices';
import type { QuestionForm } from '../skills/question';
import type { TurnContext, TurnForm } from '../skills/turn';

type Code = { code: string; name: string };
const HEADER = /^(?:bill|invoice|receipt|date|age|sex|phone|mobile|patient|name|admi|discharged? (?:on|date)|address|bed no|reg|nid|ref|ward no|cabin no|time|doctor|consultant:|note|তারিখ|রোগী|বয়স|মোবাইল|বিল নং)/i;
const TOTAL = /\b(?:grand total|net payable|total payable|total bill|total)\b|সর্বমোট|মোট/i;
const SKIP = /sub-?\s?total|discount|advance|paid|less\b|due\b|ছাড়|অগ্রিম|পরিশোধ/i;
const AMOUNT = /(?:tk\.?|bdt|৳)?\s*(\d[\d,]*(?:\.\d{1,2})?)\s*(?:\/[-=]|tk\.?|taka|টাকা)?\s*$/i;

/** Deterministic stand-in for the model: free, offline, the same answer every time. Used by tests and demos. */
export class MockAiAdapter extends AiPort {
  readonly provider: string = 'mock-deterministic';
  async complete<T>(req: AiRequest<T>): Promise<AiReply<T>> {
    const output = backOffice(req) ?? (req.capability === 'next_step' ? this.turn(req.untrusted, req.context as unknown as TurnContext) : req.capability === 'match_prices' ? this.prices(req.untrusted, (req.context.items ?? []) as PriceItem[]) : req.capability === 'read_bill' ? this.bill(req.untrusted, (req.context.benefits ?? []) as Code[]) : this.question(req.untrusted, (req.context.benefits ?? []) as Code[], (req.context.exclusions ?? []) as Code[]));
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

  private prices(text: string, items: PriceItem[]): PricesForm {
    const has = (c: string) => items.some((i) => i.code === c);
    const table: [RegExp, string][] = [[/\bicu\b|intensive care|আইসিইউ/, 'ICU'], [/caesar|c-section|সিজার/, 'CAESAR'], [/\b(?:room|cabin|bed|ward)\b|কেবিন|বেড/, 'ROOM'], [/x-?\s?ray|এক্স-?রে/, 'XRAY'], [/ultraso|\busg\b|আল্ট্রা/, 'ULTRA'], [/\bcbc\b|blood (?:test|count)|রক্ত পরীক্ষা/, 'CBC'], [/doctor|consult|visit|ডাক্তার/, 'CONSULT'], [/surgery|operation|appendic|অপারেশন/, 'SURGERY']];
    return { lines: text.split('\n').flatMap((row) => {
      const m = row.match(/^(\d+)\. (.*)$/); if (!m) return [];
      const t = latinDigits(m[2]).toLowerCase(), hits = table.filter(([re, c]) => has(c) && re.test(t));
      const q = t.match(/(\d{1,3})\s*(?:days?|nights?|দিন)/) ?? t.match(/x\s?(\d{1,3})\b/) ?? t.match(/(\d{1,3})\s*(?:times|visits|tests|pcs|বার)/);
      const packed = /package|প্যাকেজ/.test(t) && hits[0]?.[1] !== 'CAESAR';
      return [{ line: Number(m[1]), item: hits.length && !packed ? hits[0][1] : 'NONE', quantity: q ? q[0] : null, confidence: hits.length > 1 || /\?|misc|various/.test(t) ? 0.5 : 0.9 }];
    }) };
  }

  /** Reads one chat message with fixed patterns: enough for tests and a demo, not a stand-in for real understanding. */
  private turn(q: string, c: TurnContext): TurnForm {
    const text = latinDigits(q), t = text.toLowerCase(), bn = /[ঀ-৿]/.test(q), steps = c.steps.map((s) => s.name), fields: TurnForm['fields'] = [];
    const put = (key: string, m: RegExpMatchArray | null, value?: string) => { if (m && c.fields.some((f) => f.key === key) && !fields.some((f) => f.key === key)) fields.push({ key, value: value ?? m[0], evidence: q.substr(m.index!, m[0].length) }); };
    const pick = (key: string, table: [RegExp, string][]) => { for (const [re, v] of table) { const m = t.match(re); if (m) return put(key, m, v); } };
    const asked = c.asked[0], out = (step: string, confidence = 0.9): TurnForm => ({ step, fields, language: bn ? 'bn' : 'en', confidence });
    const date = () => {
      const iso = t.match(/\d{4}-\d{2}-\d{2}/); if (iso) return put(c.fields.find((f) => f.type === 'date')!.key, iso, iso[0]);
      const back = t.match(/today|আজ|yesterday|গতকাল|tomorrow|আগামীকাল|(\d{1,2}) days ago/); if (!back) return;
      const n = back[1] ? -Number(back[1]) : /yesterday|গতকাল/.test(back[0]) ? -1 : /tomorrow|আগামীকাল/.test(back[0]) ? 1 : 0;
      put(c.fields.find((f) => f.type === 'date')!.key, back, new Date(Date.parse(`${c.today}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10));
    };
    if (/\b(?:human|real person|agent please|speak to (?:a|some)|talk to (?:a|some)|someone real|complain)|মানুষের সাথে|কর্মীর সাথে|অভিযোগ/.test(t)) return c.done.length ? out('FINISH') : out('ASK_PERSON');
    const next = (...want: (string | false)[]) => { const s = (want.filter(Boolean) as string[]).find((x) => steps.includes(x) && !c.done.includes(x)); return s ? out(s) : c.done.length ? out('FINISH') : out('UNCLEAR', 0.3); };
    const lone = t.trim().match(/^\D{0,12}(\d[\d,.]*)\s*(?:years?(?: old)?|cc|lakh|lac|crore|thousand|k|tk|taka|বছর|লাখ|হাজার|সিসি|টাকা)?\D{0,6}$/);

    if (steps.includes('price')) {
      pick('area', [[/char ?sonali|sonali|চর ?সোনালী|সোনালি/, 'CHAR_SONALI'], [/nodipur|নদীপুর/, 'NODIPUR']]);
      pick('kind', [[/\bcar\b|bike|crash|accident|bumper|stolen|গাড়ি|গাড়ী|দুর্ঘটনা|এক্সিডেন্ট/, 'MOTOR'], [/hospital|admitted|surgery|operation|fever|dengue|typhoid|sick|হাসপাতাল|হাসপাতালে|ভর্তি|জ্বর|ডেঙ্গু|অপারেশন|বেমার/, 'HEALTH']]);
      date();
      put('amount', t.match(/(?:tk\.?|bdt|৳|taka)\s*[\d,]+|[\d.,]+\s*(?:lakh|thousand|taka|tk\b|লাখ|হাজার|টাকা)/));
      const at = q.match(/(?:at|in) ((?:[A-Z][\w.]*\s?){1,4}(?:Hospital|Clinic))/), name = at ? q.match(at[1].trim()) : q.match(/[ঀ-৿]+(?: [ঀ-৿]+)? (?:হাসপাতালে|হাসপাতাল)/) ?? q.match(/(?:[A-Z][\w.]*\s){1,3}(?:Hospital|Clinic)/);
      put('hospital', name);
      put('what', t.match(/dengue(?: fever)?|typhoid|appendix(?: operation)?|fever|surgery|broken (?:leg|arm)|crash\w*|accident|ডেঙ্গু|জ্বর|অপারেশন|দুর্ঘটনা|এক্সিডেন্ট/));
      const price = /price|cost|premium|how much is|দাম|কত খরচ|প্রিমিয়াম|দর কত/.test(t), buy = /\bbuy\b|i want (?:flood )?cover|কিনতে|কিনব|কিনমু|নিতে চাই/.test(t);
      const covered = /covered|my cover|my policy|am i|কভার আছে|আমার পলিসি|আমার বীমা|কভার আছে কি/.test(t), money = /my money|where is|paid|payment|claim status|status|আমার টাকা|টাকা কই|টাকা কবে|টাকা কোথায়|দাবির অবস্থা/.test(t);
      const claim = !money && !price && (fields.some((f) => f.key === 'what' || f.key === 'kind' || f.key === 'hospital') || /claim|দাবি|damaged|ক্ষতি/.test(t) || (c.asked.length > 0 && fields.some((f) => f.key !== 'area')));
      if (c.asked[0] === 'area' && fields.some((f) => f.key === 'area')) return out(String(c.known.intent ?? 'price'));
      if (c.asked.length === 1 && !fields.length && (asked === 'what' || asked === 'hospital') && t.length > 2 && !t.includes('…')) { put(asked, t.match(/.+/)); return out('open_claim'); }
      return next(money && 'money', buy && 'buy', price && 'price', covered && 'covered', claim && 'open_claim');
    }
    if (steps.includes('quote')) {
      pick('line', [[/health|hospital|medical|হেলথ|স্বাস্থ্য|হাসপাতাল|চিকিৎসা/, 'HEALTH'], [/motor(?!bike)|\bcar\b|vehicle|motorbike|motorcycle|\bbike\b|গাড়ি|মোটর/, 'MOTOR'], [/\blife\b|\bterm\b|জীবন|লাইফ/, 'LIFE']]);
      pick('plan', [[/bronze|cheapest|ব্রোঞ্জ/, 'BRONZE'], [/silver|সিলভার/, 'SILVER'], [/\bgold\b|গোল্ড/, 'GOLD']]);
      pick('spouse', [[/without (?:my )?(?:wife|husband|spouse)/, 'no'], [/\b(?:wife|husband|spouse)\b|স্ত্রী|স্বামী/, 'yes']]);
      put('children', t.match(/(\d)\s*(?:children|kids|child|সন্তান)/)); pick('smoker', [[/(?:do not|don't|non-?)\s*smok\w*|ধূমপান করি না/, 'no'], [/smok\w*|ধূমপান/, 'yes']]);
      pick('vehicleClass', [[/motorbike|motorcycle|\bbike\b|বাইক/, 'MOTORBIKE'], [/\bcar\b|গাড়ি/, 'CAR']]); put('engineCc', t.match(/\d{2,4}\s*(?:cc|সিসি)/));
      const motor = c.known.line === 'MOTOR' || fields.some((f) => f.key === 'line' && f.value === 'MOTOR');
      if (motor) put('vehicleAgeYears', t.match(/\d{1,2}[\s-]*(?:years?[\s-]*old|yrs? old|বছরের পুরোনো|বছর পুরোনো)/)); else put('age', t.match(/\d{2}[\s-]*(?:years?[\s-]*old|yrs?|years?(?!\s*term)|y\b|বছর)/) ?? t.match(/(?:\bage|\baged|\bi am|\bi'm|বয়স)\s*(\d{2})/));
      put('termYears', t.match(/\d{1,2}[\s-]*(?:year|yr)s?[\s-]*term/)); const money = t.match(/[\d.,]+\s*(?:lakh|lac|crore|লাখ|কোটি)/); if (money) put(motor ? 'vehicleValue' : 'sumAssured', money);
      if (lone && asked && c.asked.length === 1) put(asked, t.trim() === t ? t.match(/\d[\d,.]*\s*\S*/) : t.match(/\d[\d,.]*/));
      put('product', t.match(/(?:number|plan|no\.?)\s*(\d)\b|\b(?:first|second|third)\b/), undefined);
      const p = fields.find((f) => f.key === 'product'); if (p && !/\d/.test(p.evidence)) fields.splice(fields.indexOf(p), 1);
      const explain = /what (?:does|do|is).*(?:cover|includ)|exclu|not cover|waiting|explain|details|what.*(?:include|get)|কী কী|কী আছে|বাদ|অপেক্ষা/.test(t), facts = fields.some((f) => f.key !== 'product');
      return next((facts || (!explain && /insur|policy|quote|price|cost|বীমা|দাম|প্রিমিয়াম/.test(t))) && 'quote', explain && 'explain_product');
    }
    const no = t.match(/clm-[a-z]+-\d+/); put('claimNo', no);
    if (steps.includes('open_claim')) {
      const yes = q.trim().match(/^(?:yes|ok(?:ay)?|sure|go ahead|confirm|হ্যাঁ|জি|ঠিক আছে)/i), not = q.trim().match(/^(?:no\b|don't|wait|না\b|না$|না,)/i);
      if (asked === 'confirm' && (yes || not)) { put('confirm', yes ?? not, yes ? 'yes' : 'no'); }
      const status = /status|how is my|where is my|when will|missing|still need|paid yet|অবস্থা|কবে পাব|কী লাগবে/.test(t) || (!!no && !fields.some((f) => f.key !== 'claimNo'));
      pick('kind', [[/\bcar\b|vehicle|bike|crash|accident|bumper|stolen|গাড়ি|দুর্ঘটনা/, 'MOTOR'], [/hospital|clinic|admitted|surgery|operation|fever|dengue|typhoid|illness|sick|হাসপাতাল|ভর্তি|জ্বর|ডেঙ্গু|অপারেশন/, 'HEALTH']]);
      put('policy', t.match(new RegExp((c.fields.find((f) => f.key === 'policy')?.options ?? []).map((o) => o.value.toLowerCase().replace(/[^a-z0-9-]/g, '.')).join('|') || '$^')), undefined);
      const pol = fields.find((f) => f.key === 'policy'); if (pol) pol.value = pol.evidence.toUpperCase();
      date(); put('amount', t.match(/(?:tk\.?|bdt|৳|taka)\s*[\d,]+(?:\.\d+)?|[\d.,]+\s*(?:lakh|lac|thousand|taka|tk\b|লাখ|হাজার|টাকা)/)); if (lone && asked === 'amount') put('amount', t.match(/\d[\d,.]*/));
      const at = q.match(/(?:at|in) ((?:[A-Z][\w.]*\s?){1,4}(?:Hospital|Clinic|Medical(?: Centre)?))/) ?? null, name = at ? q.match(at[1]) : q.match(/[ঀ-৿]+(?: [ঀ-৿]+)? (?:হাসপাতাল|ক্লিনিক)/) ?? q.match(/(?:[A-Z][\w.]*\s){1,3}(?:Hospital|Clinic|Medical)/); put('hospital', name);
      put('what', t.match(/dengue(?: fever)?|typhoid|appendix(?: operation)?|appendicitis|pneumonia|fever|surgery|broken (?:leg|arm)|hit (?:a|by|my)[\w ]*|crash\w*|bumper[\w ]*|(?:car|bike) (?:was )?(?:stolen|damaged)|accident|ডেঙ্গু|জ্বর|অপারেশন|দুর্ঘটনা/));
      if (c.asked.length === 1 && !fields.length && (asked === 'what' || asked === 'hospital') && t.length > 2) put(asked, t.match(/.+/));
      const claim = /claim|দাবি/.test(t);
      return next(!status && (claim || fields.some((f) => f.key !== 'claimNo')) && 'open_claim', status && 'claim_status');
    }
    date();
    const items = c.fields.find((f) => f.key === 'item')?.options ?? []; pick('item', ([[/\bicu\b|আইসিইউ/, 'ICU'], [/room|cabin|bed|কেবিন/, 'ROOM'], [/caesar|c-section|সিজার/, 'CAESAR'], [/x-?ray|এক্স-?রে/, 'XRAY'], [/ultrasound|আল্ট্রা/, 'ULTRA'], [/blood|cbc|রক্ত/, 'CBC'], [/doctor|consult|ডাক্তার/, 'CONSULT'], [/surgery|operation|অপারেশন/, 'SURGERY']] as [RegExp, string][]).filter(([, v]) => items.some((i) => i.value === v)));
    const price = /price|rate|agreed|tariff|how much|charge|দাম|রেট|কত/.test(t), visit = /surveyor|survey|inspect|visit(?! charge)|সার্ভেয়ার|পরিদর্শন/.test(t) || (['claimNo', 'visitDate'].includes(asked) && fields.length > 0);
    return next(visit && 'propose_visit', price && 'agreed_price', !visit && !price && (/status|case|claim|payment|paid|approv|pre-?auth|অবস্থা|দাবি|কেস|টাকা/.test(t) || !!no) && 'case_status');
  }
}
