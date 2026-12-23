/**
 * What no product may ask about. A word check cannot catch a question hidden behind an innocent name, so the person who
 * approves a product still reads every question; it stops the honest mistake and the careless draft.
 */
const TOPICS: [string, RegExp][] = [
  ['religion', /\b(religions?|religious|faith|creed|caste|muslims?|islam|hindus?|christians?|buddhists?)\b|ধর্ম|মুসলিম|মুসলমান|হিন্দু|খ্রিস্টান|বৌদ্ধ/],
  ['genetics', /\b(genetics?|genes?|genomes?|genomic|dna|hereditary|inherited)\b|জেনেটিক|বংশগত|ডিএনএ/],
  ['private messages', /\b(private messages?|messages|sms|whatsapp|messenger|chats?|inbox|call (log|record|history)s?|contact list|phonebook|browsing|social media)\b|হোয়াটসঅ্যাপ|মেসেঞ্জার|খুদে বার্তা|ব্যক্তিগত বার্তা|কল লিস্ট/],
];
/** camelCase and UPPER_SNAKE names are split into words first: `callHistory` is "call history". */
const words = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase().normalize('NFC');
export function forbiddenTopic(texts: (string | undefined)[]): string | null {
  const all = texts.filter((t): t is string => !!t).map(words);
  return TOPICS.find(([, re]) => all.some((t) => re.test(t)))?.[0] ?? null;
}
