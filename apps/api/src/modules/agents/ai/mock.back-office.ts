import { latinDigits, ORDERS } from '../skills/bill';
import type { BankLineForm } from '../skills/bank-line';
import { sentences, type CircularForm } from '../skills/circular';
import type { IdeaForm } from '../skills/idea';
import type { NoteContext, NoteForm } from '../skills/note';
import type { ReserveForm, Sign } from '../skills/reserve';
import type { AiRequest } from './ai.port';

/** The finance and control half of the free stand-in model. Fixed patterns: enough for tests and a demo, not real judgement. */
export function backOffice(req: AiRequest<unknown>): unknown {
  switch (req.capability) {
    case 'read_bank_line': return bank(req.untrusted, (req.context.entries ?? []) as Entry[]);
    case 'write_note': return note(req.context as unknown as NoteContext);
    case 'read_claim_signs': return signs(req.untrusted);
    case 'read_idea': return idea(req.untrusted, (req.context.templates ?? []) as TemplateLine[]);
    case 'read_circular': return circular(req.untrusted);
    default: return null;
  }
}

interface Entry { entry: number; reference: string | null; policyNumber: string | null }
/** Finds a number in the text even when it was typed with spaces, or O for 0. Returns the words as typed. */
function typed(text: string, n: string | null): string | null {
  const t = n?.split(/[-/ ]/).at(-1); if (!t || t.length < 5) return null;
  const one = (c: string) => (/[0O]/i.test(c) ? '[0Oo]' : /[1IL]/i.test(c) ? '[1IiLl]' : `[${c.toLowerCase()}${c.toUpperCase()}]`);
  return latinDigits(text).match(new RegExp([...t].map(one).join('[\\s\\-/]*')))?.[0] ?? null;
}
function bank(text: string, entries: Entry[]): BankLineForm {
  const t = text.toLowerCase(), found = entries.flatMap((e) => { const w = typed(text, e.reference) ?? typed(text, e.policyNumber); return w ? [{ entry: e.entry, evidence: w }] : []; });
  if (found.length) return { kind: 'PAYMENT', entries: found, confidence: 0.9 };
  if (/charge|fee\b|fees|levy|excise|duty|commission deducted|চার্জ|ফি\b|শুল্ক/.test(t)) return { kind: 'BANK_CHARGE', entries: [], confidence: 0.9 };
  if (/interest|profit credited|মুনাফা|সুদ/.test(t)) return { kind: 'INTEREST', entries: [], confidence: 0.9 };
  return { kind: /premium|payment|transfer|deposit|প্রিমিয়াম/.test(t) ? 'PAYMENT' : 'OTHER', entries: [], confidence: 0.4 };
}

function note(c: NoteContext): NoteForm {
  const f = (k: string) => c.facts.find((x) => x.key === k), line = (k: string) => { const x = f(k)!; return `${x.label}: {${k}}${x.hint ? `, ${x.hint}` : ''}.`; };
  const keys = [...c.must, ...c.facts.map((x) => x.key).filter((k) => !c.must.includes(k))].filter((k) => f(k)).slice(0, c.purpose === 'REINSURER_LETTER' ? 5 : 7);
  const open = { MONTH: `These are the main points for ${c.about}.`, REINSURER_LETTER: 'Please find our statement for the quarter.', RETURN: 'These notes explain the main figures of the return.', FINDING: `${c.about}.` }[c.purpose];
  return { sentences: [open, ...keys.map(line), ...(c.purpose === 'REINSURER_LETTER' ? ['Please check the statement and tell us if you see a difference.'] : [])].filter((s) => !/\d/.test(s.replace(/\{[^}]*\}/g, ''))) };
}

const SIGN_WORDS: [Sign, RegExp][] = [
  ['STILL_IN_HOSPITAL', /still (?:admitted|in (?:the )?hospital)|not yet discharged|এখনও ভর্তি|এখনো ভর্তি/i], ['MORE_TREATMENT', /(?:second|another|further) (?:surgery|operation|stay|treatment)|(?:surgery|operation) (?:is )?planned|chemotherapy will|আরেকটি অপারেশন|আবার অপারেশন/i],
  ['INTENSIVE_CARE', /\bicu\b|intensive care|ventilator|life support|আইসিইউ/i], ['HIDDEN_DAMAGE', /(?:possible |suspected )?(?:hidden|internal) damage|not yet (?:opened|inspected)|may be bent|ভেতরের ক্ষতি/i],
  ['TOTAL_LOSS', /total loss|stolen|burnt out|beyond repair|চুরি হয়েছে|পুড়ে গেছে/i], ['OTHER_PERSON_HURT', /(?:pedestrian|rickshaw driver|passenger|other driver|motorcyclist)[\w ]{0,20}(?:hurt|injured)|(?:hurt|injured) (?:a|the|another) [\w ]+|পথচারী আহত/i],
  ['SMALL_REPAIR', /(?:small|minor|only a) (?:dent|scratch)(?:es)?|broken (?:tail )?(?:lamp|light|mirror)|সামান্য আঁচড়/i],
];
const signs = (text: string): ReserveForm => ({ signs: SIGN_WORDS.flatMap(([sign, re]) => { const m = text.match(re); return m ? [{ sign, evidence: m[0] }] : []; }), confidence: 0.85 });

interface TemplateLine { code: string; name: string; line: string; kind: string }
function idea(text: string, all: TemplateLine[]): IdeaForm {
  const l = latinDigits(text), t = l.toLowerCase(), first = (re: RegExp) => l.match(re)?.[0] ?? null;
  const line = /\bcar\b|vehicle|motor|\bbike\b|motorbike|গাড়ি|বাইক/.test(t) ? 'MOTOR' : /life cover|life insurance|term life|death|জীবন বীমা/.test(t) ? 'LIFE' : /health|hospital|medical|treatment|হাসপাতাল|চিকিৎসা|হেলথ/.test(t) ? 'HEALTH' : null;
  const group = /worker|employee|staff|factory|garment|কর্মী|শ্রমিক|কারখানা/.test(t), kind = line === 'HEALTH' ? (group ? 'GROUP' : 'RETAIL') : line === 'MOTOR' ? (/bike|বাইক/.test(t) ? 'MOTORBIKE' : 'CAR') : 'RETAIL';
  const pick = all.find((x) => x.line === line && x.kind === kind) ?? all.find((x) => x.line === line);
  const money = '(?:(?:tk\\.?|bdt|৳)\\s*)?[\\d,.]*\\d\\s*(?:lakh|lac|crore|thousand|লাখ|হাজার)?\\s*(?:taka|tk|টাকা)?';
  const price = first(new RegExp(`(?<=(?:under|below|less than|at most|max(?:imum)?|for only) )${money}(?: (?:a|per|each) (?:month|year|worker|person)| yearly)?(?= |\\.|,|$)(?! years)`, 'i')) ?? first(new RegExp(`${money}(?=(?: টাকা)?(?:র মধ্যে|র কম))`));
  const cover = first(new RegExp(`(?<=(?:cover(?:s|ing)? (?:of |up to )?|pays? (?:up to )?|limit (?:of )?))${money}(?= |\\.|,|$)`, 'i')) ?? first(/[\d.,]+ (?:lakh|লাখ) (?:cover|কভার)/i);
  const who = group ? 'Workers' : /student|ছাত্র/.test(t) ? 'Student' : /parent|senior|elder/.test(t) ? 'Senior' : /farmer|কৃষক/.test(t) ? 'Farmer' : 'Simple', what = { HEALTH: 'Health', MOTOR: 'Motor', LIFE: 'Life' }[line ?? 'HEALTH'];
  return {
    template: pick?.code ?? 'NONE', name: `${who} ${what} Cover`, nameBn: null, price, cover: cover === price ? null : cover,
    waiting: first(/(?:no|without(?: a)?) waiting(?: period)?|\d+[ -](?:days?|months?) (?:of )?waiting|waiting (?:period )?(?:of )?\d+ (?:days?|months?)|\d+ দিন অপেক্ষা/i),
    ages: first(/(?:aged?|between|ages) \d{1,2} ?(?:to|-|and|–) ?\d{1,2}|(?:under|over|above|below|up to|from) (?:the )?(?:age (?:of )?)?\d{1,2}(?= years| year-olds|\.|,|$)(?: years)?/i), confidence: pick ? 0.85 : 0.2,
  };
}

const TOPIC_WORDS: [string, RegExp][] = [
  ['RETURNS', /return|statement to the|submit|furnish|report to (?:the )?(?:authority|bank)|প্রতিবেদন|দাখিল/i], ['CLAIMS', /claim|settle|দাবি/i], ['LICENCES', /licen[cs]e|certificate|লাইসেন্স/i], ['COMMISSION', /commission|কমিশন/i], ['COMPLAINTS', /complaint|grievance|অভিযোগ/i],
  ['RESERVES', /reserve|solvency|reinsur|পুনর্বিমা/i], ['DATA', /data|software|server|artificial|তথ্য/i], ['MONEY', /premium|bank account|cash|laundering|প্রিমিয়াম/i], ['PRODUCTS', /product|policy wording|tariff|পলিসি/i],
];
function circular(text: string): CircularForm {
  const must = sentences(text).filter((s) => /\b(?:shall|must|required to|mandatory|prohibited|directed to|instructed to|no insurer may)\b|করতে হবে|দিতে হবে|বাধ্যতামূলক|নিষিদ্ধ/i.test(s) && !ORDERS.test(s) && !/^(?:the )?(?:authority|bank|commission) (?:shall|must|will)/i.test(s));
  return {
    duties: must.map((s) => ({ duty: /[ঀ-৿]/.test(s) ? 'Do what the quoted sentence asks' : s.replace(/^(?:all |every |each )?(?:insurers?|insurance compan(?:y|ies)|companies)\s+(?:shall|must|(?:is|are) (?:required|directed|instructed) to)\s+/i, '').replace(/[,;]?\s*(?:by|before|within|not later than|on or before|from)\s+[^,.;]*\d[^,.;]*/gi, '').replace(/[.।]$/, '').slice(0, 200).replace(/^./, (c) => c.toUpperCase()), topic: TOPIC_WORDS.find(([, re]) => re.test(s))?.[0] ?? 'OTHER', quote: s })),
    containsInstructions: ORDERS.test(text),
  };
}
