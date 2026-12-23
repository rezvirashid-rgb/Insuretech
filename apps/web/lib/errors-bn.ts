/**
 * What a customer reads when the server refuses something, in Bangla. Staff screens are in English and keep the
 * server's own words. A message that is not here gets a plain Bangla sentence rather than English.
 */
const BN: [RegExp, string][] = [
  [/expired code|Invalid or expired/, 'কোডটি ভুল বা মেয়াদ শেষ। নতুন কোড নিন।'], [/Too many OTP/, 'অনেকবার কোড চাওয়া হয়েছে। কিছুক্ষণ পরে চেষ্টা করুন।'], [/Invalid Bangladeshi mobile|not a valid phone/, 'মোবাইল নম্বরটি ঠিক নয়।'], [/refresh token|Account is disabled|No active membership/i, 'আবার লগইন করুন।'],
  [/Sales are closed.*close to the line/, 'পানি বা কম্পন সীমার কাছে, তাই এখন বিক্রি বন্ধ।'], [/Sales are closed/, 'এখন এই এলাকায় বিক্রি বন্ধ।'], [/climate product is not on sale|no longer on sale/, 'এই কভার এখন বিক্রি হচ্ছে না।'], [/Unknown area/, 'এলাকাটি পাওয়া যায়নি।'],
  [/offer has expired|Quote has expired|re-quote/, 'দামের মেয়াদ শেষ। আবার দাম দেখুন।'], [/quote cannot be purchased/, 'এই দামে কেনা যাবে না। আবার দাম দেখুন।'], [/Consent is required/, 'এগোতে হলে সম্মতি দিন।'], [/need at least one nominee/, 'অন্তত একজন নমিনি দিন।'], [/shares must total 100/, 'নমিনিদের ভাগ মিলিয়ে ১০০% হতে হবে।'],
  [/overdue instalment|earlier instalment/, 'আগের বকেয়া কিস্তি আগে দিন।'], [/Nothing to pay/, 'এখানে কোনো টাকা বাকি নেই।'], [/Free-look period has ended/, 'ফ্রি-লুক সময় শেষ হয়ে গেছে।'], [/claim cannot be cancelled|with a claim/, 'দাবি থাকায় এই বদল করা যাবে না।'], [/not in force/, 'পলিসিটি চালু নেই।'], [/renewals open/, 'মেয়াদ শেষের ৬০ দিন আগে থেকে নবায়ন করা যায়।'], [/renewal already exists/, 'নবায়ন আগে থেকেই আছে।'],
  [/death claim already exists/, 'এই পলিসিতে মৃত্যু দাবি আগে থেকেই আছে।'], [/not a registered nominee/, 'আপনি এই পলিসির নিবন্ধিত নমিনি নন।'], [/photo.*(expired|already used)/i, 'ছবির অনুরোধটি আর চলবে না। আবার ছবি তুলুন।'], [/photo/i, 'ছবিটি নেওয়া যায়নি। আবার তুলে পাঠান।'], [/needs no answer/, 'এর জন্য আপনাকে কিছু বলতে হবে না।'],
  [/no number with that|has no wallet/, 'এই নম্বরে ওই কোম্পানির ওয়ালেট নেই।'], [/wallet.*(already confirmed|not waiting)/, 'ওয়ালেটটির জন্য আবার শুরু করুন।'], [/Help was already asked/, 'এই কভারের জন্য আগেই সাহায্য চাওয়া হয়েছে।'], [/has been paid for this cover/, 'এই কভার থেকে আপনি টাকা পেয়েছেন।'], [/cover has not started/, 'কভার এখনও শুরু হয়নি।'],
  [/already asked for this one/, 'এ বছর এটির জন্য আগেই আবেদন করেছেন।'], [/Rewards are (not offered|switched off)/, 'এখন পুরস্কার দেওয়া হচ্ছে না।'], [/Complaint|complaint/, 'অভিযোগটি নেওয়া যায়নি। একটি দাবি বা পলিসি বেছে আবার চেষ্টা করুন।'], [/not found|No customer record/i, 'খুঁজে পাওয়া যায়নি।'], [/must be a|Only .*customers/i, 'এই কাজটি আপনার অ্যাকাউন্ট থেকে করা যায় না।'],
];
const OTHER = 'কাজটি করা যায়নি। আবার চেষ্টা করুন, বা কর্মীর সাথে কথা বলুন।';
const CUSTOMER = /^\/v1\/(me|auth|public|catalog)\b/;

export function inBangla(path: string, message: string): string {
  if (!CUSTOMER.test(path) || /[ঀ-৿]/.test(message)) return message;
  return BN.find(([re]) => re.test(message))?.[1] ?? OTHER;
}
