import type { TestCase } from './engine';
import type { z } from 'zod';
import type { ProductDefinition } from './schema';

/** Seeds are authored as raw input; defaults (e.g. `show`) are applied by validateDefinition. */
type ProductDefinitionInput = z.input<typeof ProductDefinition>;

/** Illustrative tariffs for the POC. NOT actuarial. Replace with a design partner's real rate card. */
type E = unknown;
const v = (p: string): E => ({ var: p });
const add = (...a: E[]): E => ({ '+': a });
const sub = (a: E, b: E): E => ({ '-': [a, b] });
const mul = (...a: E[]): E => ({ '*': a });
/** x * p / 100, rounded half-up. Integer multiply first so .5 boundaries are exact. */
const pct = (x: E, p: E | number): E => ({ round: [{ '/': [{ '*': [x, p] }, 100] }] });
const bps = (x: E, b: E): E => ({ round: [{ '/': [{ '*': [x, b] }, 10000] }] });
const iff = (...a: E[]): E => ({ if: a });
const gt = (a: E, b: E): E => ({ '>': [a, b] });
const lt = (a: E, b: E): E => ({ '<': [a, b] });
const eq = (a: E, b: E): E => ({ '==': [a, b] });
const or = (...a: E[]): E => ({ or: a });
const and = (...a: E[]): E => ({ and: a });
const taka = (t: number) => t * 100;

export interface SeedProduct { tenantCode: 'ALPHA' | 'BETA'; definition: ProductDefinitionInput; tests: TestCase[]; makerEmail?: never }

const PROPOSAL_DOCS = ['NID_FRONT', 'NID_BACK', 'PHOTO'];
const AGES = [[18, 30], [31, 40], [41, 50], [51, 60], [61, 65]] as const;

function healthFamily(o: { code: string; name: { en: string; bn: string }; factor: number; waitingDays: number; daycare: boolean; extraExclusion?: { code: string; en: string; bn: string } }): ProductDefinitionInput {
  const base: Record<string, number[]> = {
    BRONZE: [4200, 5400, 7200, 10500, 14000], SILVER: [6500, 8300, 11000, 16000, 21500], GOLD: [10000, 12800, 17000, 24500, 33000],
  };
  const rows = Object.entries(base).flatMap(([plan, vals]) => AGES.map((a, i) => ({ key: { plan, age: [a[0], a[1]] as [number, number] }, value: taka(vals[i]) * o.factor / 100 })));
  return {
    line: 'HEALTH', code: o.code, name: o.name, takaful: false,
    description: { en: 'Hospitalisation cover for you, your spouse and up to four children. Illustrative tariff.', bn: 'আপনি, আপনার স্ত্রী/স্বামী ও সর্বোচ্চ চার সন্তানের হাসপাতালে ভর্তির কভার। (উদাহরণমূলক হার)' },
    health: { segment: 'RETAIL', networkMode: 'BOTH', roomRentPerDay: taka(5000) },
    inputs: [
      { key: 'age', label: { en: 'Your age', bn: 'আপনার বয়স' }, type: 'integer', required: true, min: 0, max: 100 },
      { key: 'plan', label: { en: 'Plan', bn: 'প্ল্যান' }, type: 'enum', required: true, options: [
        { value: 'BRONZE', label: { en: 'Bronze (Tk 3 lakh)', bn: 'ব্রোঞ্জ (৩ লাখ)' } }, { value: 'SILVER', label: { en: 'Silver (Tk 5 lakh)', bn: 'সিলভার (৫ লাখ)' } }, { value: 'GOLD', label: { en: 'Gold (Tk 10 lakh)', bn: 'গোল্ড (১০ লাখ)' } }] },
      { key: 'spouse', label: { en: 'Include spouse', bn: 'স্ত্রী/স্বামী অন্তর্ভুক্ত' }, type: 'boolean', required: false, default: false },
      { key: 'children', label: { en: 'Number of children', bn: 'সন্তানের সংখ্যা' }, type: 'integer', required: false, default: 0, min: 0, max: 10 },
      { key: 'smoker', label: { en: 'Smoker', bn: 'ধূমপায়ী' }, type: 'boolean', required: false, default: false },
    ],
    eligibility: [
      { id: 'age_range', when: or(lt(v('input.age'), 18), gt(v('input.age'), 65)), message: { en: 'Primary member must be aged 18 to 65.', bn: 'প্রধান সদস্যের বয়স ১৮ থেকে ৬৫ হতে হবে।' } },
      { id: 'max_children', when: gt(v('input.children'), 4), message: { en: 'A maximum of 4 children can be covered.', bn: 'সর্বোচ্চ ৪ জন সন্তান অন্তর্ভুক্ত করা যাবে।' } },
    ],
    coverages: [
      { code: 'HOSPITALISATION', name: { en: 'In-patient hospitalisation', bn: 'ভর্তিকালীন চিকিৎসা' }, limitBy: { input: 'plan', values: { BRONZE: taka(300000), SILVER: taka(500000), GOLD: taka(1000000) } }, subLimits: [{ code: 'ROOM_RENT', name: { en: 'Room rent per day', bn: 'দৈনিক রুম ভাড়া' }, limit: taka(5000) }], deductible: 0, coPayPct: 0, waitingDays: o.waitingDays, optional: false },
      { code: 'AMBULANCE', name: { en: 'Ambulance', bn: 'অ্যাম্বুলেন্স' }, limit: taka(5000), subLimits: [], deductible: 0, coPayPct: 0, waitingDays: 0, optional: false },
      ...(o.daycare ? [{ code: 'DAYCARE', name: { en: 'Day-care procedures', bn: 'ডে-কেয়ার চিকিৎসা' }, limit: taka(50000), subLimits: [], deductible: 0, coPayPct: 10, waitingDays: 0, optional: false }] : []),
      { code: 'PRE_POST_HOSPITALISATION', name: { en: '30 days before / 60 days after', bn: 'ভর্তির ৩০ দিন আগে / ৬০ দিন পরে' }, limit: taka(25000), subLimits: [], deductible: 0, coPayPct: 0, waitingDays: 0, optional: false },
    ],
    exclusions: [
      { code: 'PRE_EXISTING_2Y', text: { en: 'Pre-existing conditions for the first 2 years', bn: 'প্রথম ২ বছর পূর্ব-বিদ্যমান রোগ' } },
      { code: 'COSMETIC', text: { en: 'Cosmetic and aesthetic procedures', bn: 'প্রসাধনী ও সৌন্দর্যবর্ধক চিকিৎসা' } },
      { code: 'SELF_INFLICTED', text: { en: 'Self-inflicted injury', bn: 'স্বেচ্ছাকৃত আঘাত' } },
      ...(o.extraExclusion ? [{ code: o.extraExclusion.code, text: { en: o.extraExclusion.en, bn: o.extraExclusion.bn } }] : []),
    ],
    tables: [{ id: 'basePremium', columns: [{ name: 'plan', type: 'exact' }, { name: 'age', type: 'range' }], rows }],
    rating: { steps: [
      { id: 'base', label: { en: 'Base premium (primary member)', bn: 'মূল প্রিমিয়াম' }, expr: { lookup: ['basePremium', v('input.plan'), v('input.age')] }, show: true },
      { id: 'spouseLoad', label: { en: 'Spouse', bn: 'স্ত্রী/স্বামী' }, expr: iff(v('input.spouse'), pct(v('steps.base'), 90), 0), show: true },
      { id: 'childLoad', label: { en: 'Children', bn: 'সন্তান' }, expr: mul(v('input.children'), pct(v('steps.base'), 40)), show: true },
      { id: 'gross', label: { en: 'Gross premium', bn: 'মোট প্রিমিয়াম' }, expr: add(v('steps.base'), v('steps.spouseLoad'), v('steps.childLoad')) },
      { id: 'smokerLoad', label: { en: 'Smoker loading (15%)', bn: 'ধূমপায়ী লোডিং (১৫%)' }, expr: iff(v('input.smoker'), pct(v('steps.gross'), 15), 0), show: true },
      { id: 'net', component: 'NET', label: { en: 'Net premium', bn: 'নিট প্রিমিয়াম' }, expr: add(v('steps.gross'), v('steps.smokerLoad')) },
      { id: 'vat', component: 'VAT', label: { en: 'VAT (15%)', bn: 'ভ্যাট (১৫%)' }, expr: pct(v('steps.net'), 15), show: true },
      { id: 'total', label: { en: 'Total payable', bn: 'মোট প্রদেয়' }, expr: add(v('steps.net'), v('steps.vat')) },
    ] },
    underwriting: { rules: [
      { id: 'age_over_55', when: gt(v('input.age'), 55), decision: 'REFER', reason: { en: 'Medical underwriting is required for applicants over 55.', bn: '৫৫ বছরের বেশি আবেদনকারীর মেডিকেল আন্ডাররাইটিং প্রয়োজন।' } },
      { id: 'smoker_gold', when: and(v('input.smoker'), eq(v('input.plan'), 'GOLD')), decision: 'REFER', reason: { en: 'Smokers on the Gold plan need underwriter review.', bn: 'গোল্ড প্ল্যানে ধূমপায়ীদের আবেদন আন্ডাররাইটার দেখবেন।' } },
    ] },
    lifecycle: { paymentFrequencies: ['ANNUAL', 'MONTHLY'], freeLookDays: 15, graceDays: 30, renewable: true },
    documents: { proposal: PROPOSAL_DOCS, claim: ['CLAIM_FORM', 'DISCHARGE_SUMMARY', 'FINAL_BILL', 'PRESCRIPTIONS', 'INVESTIGATION_REPORTS'] },
    distribution: { channels: ['DIRECT', 'AGENT', 'BROKER', 'BANK'] },
  };
}

export const healthFamilyShield = (): ProductDefinitionInput => healthFamily({ code: 'FAMILY_HEALTH_SHIELD', name: { en: 'Family Health Shield', bn: 'ফ্যামিলি হেলথ শিল্ড' }, factor: 100, waitingDays: 30, daycare: true });
export const healthFamilyCare = (): ProductDefinitionInput => healthFamily({ code: 'FAMILY_HEALTH_CARE', name: { en: 'Family Health Care', bn: 'ফ্যামিলি হেলথ কেয়ার' }, factor: 92, waitingDays: 90, daycare: false, extraExclusion: { code: 'DENTAL_OPTICAL', en: 'Dental and optical treatment', bn: 'দাঁত ও চোখের চিকিৎসা' } });

export const groupHealthBasic = (): ProductDefinitionInput => ({
  line: 'HEALTH', code: 'GROUP_HEALTH_BASIC', name: { en: 'Group Health Basic', bn: 'গ্রুপ হেলথ বেসিক' }, takaful: false,
  description: { en: 'Employee hospitalisation cover for companies with 10 or more employees. Illustrative tariff.', bn: '১০ বা তার বেশি কর্মীর কোম্পানির জন্য হাসপাতাল খরচের কভার। দৃষ্টান্তমূলক হার।' },
  health: { segment: 'GROUP', networkMode: 'CASHLESS', roomRentPerDay: taka(3000) },
  inputs: [
    { key: 'employees', label: { en: 'Number of employees', bn: 'কর্মীর সংখ্যা' }, type: 'integer', required: true, min: 10, max: 5000 },
    { key: 'avgAge', label: { en: 'Average age', bn: 'গড় বয়স' }, type: 'integer', required: true, min: 18, max: 60 },
    { key: 'plan', label: { en: 'Plan', bn: 'প্ল্যান' }, type: 'enum', required: true, options: [{ value: 'BASIC', label: { en: 'Basic (Tk 1 lakh)', bn: 'বেসিক (১ লাখ টাকা)' } }, { value: 'STANDARD', label: { en: 'Standard (Tk 2 lakh)', bn: 'স্ট্যান্ডার্ড (২ লাখ টাকা)' } }] },
  ],
  eligibility: [],
  coverages: [{ code: 'HOSPITALISATION', name: { en: 'In-patient hospitalisation per employee', bn: 'কর্মীপ্রতি হাসপাতালে ভর্তির খরচ' }, limitBy: { input: 'plan', values: { BASIC: taka(100000), STANDARD: taka(200000) } }, subLimits: [], deductible: 0, coPayPct: 0, waitingDays: 0, optional: false }],
  exclusions: [{ code: 'PRE_EXISTING_1Y', text: { en: 'Pre-existing conditions for the first year (waived above 100 employees)', bn: 'প্রথম বছরে আগে থেকে থাকা রোগ (১০০ জনের বেশি কর্মী হলে প্রযোজ্য নয়)' } }, { code: 'COSMETIC', text: { en: 'Cosmetic procedures', bn: 'সৌন্দর্যবর্ধক চিকিৎসা' } }],
  tables: [
    { id: 'perHead', columns: [{ name: 'plan', type: 'exact' }, { name: 'avgAge', type: 'range' }], rows: [
      ...([['BASIC', [2400, 3100, 4200, 6000]], ['STANDARD', [4200, 5400, 7300, 10200]]] as const).flatMap(([plan, vals]) => ([[18, 30], [31, 40], [41, 50], [51, 60]] as const).map((a, i) => ({ key: { plan, avgAge: [a[0], a[1]] as [number, number] }, value: taka(vals[i]) }))),
    ] },
    { id: 'volumeDiscount', columns: [{ name: 'employees', type: 'range' }], rows: [{ key: { employees: [10, 49] }, value: 0 }, { key: { employees: [50, 199] }, value: 5 }, { key: { employees: [200, null] }, value: 10 }] },
  ],
  rating: { steps: [
    { id: 'perHead', label: { en: 'Premium per employee', bn: 'কর্মীপ্রতি প্রিমিয়াম' }, expr: { lookup: ['perHead', v('input.plan'), v('input.avgAge')] }, show: true },
    { id: 'gross', label: { en: 'Gross (employees × per-head)', bn: 'মোট (কর্মী × জনপ্রতি)' }, expr: mul(v('input.employees'), v('steps.perHead')), show: true },
    { id: 'discount', label: { en: 'Volume discount', bn: 'সংখ্যা অনুযায়ী ছাড়' }, expr: pct(v('steps.gross'), { lookup: ['volumeDiscount', v('input.employees')] }), show: true },
    { id: 'net', component: 'NET', label: { en: 'Net premium', bn: 'নিট প্রিমিয়াম' }, expr: sub(v('steps.gross'), v('steps.discount')) },
    { id: 'vat', component: 'VAT', label: { en: 'VAT (15%)', bn: 'ভ্যাট (১৫%)' }, expr: pct(v('steps.net'), 15), show: true },
    { id: 'total', label: { en: 'Total payable', bn: 'মোট দেয়' }, expr: add(v('steps.net'), v('steps.vat')) },
  ] },
  underwriting: { rules: [{ id: 'large_group', when: gt(v('input.employees'), 1000), decision: 'REFER', reason: { en: 'Groups over 1,000 employees need manual review.', bn: '১,০০০ জনের বেশি কর্মী হলে আমাদের কর্মী যাচাই করবেন।' } }] },
  lifecycle: { paymentFrequencies: ['ANNUAL', 'QUARTERLY'], freeLookDays: 0, graceDays: 30, renewable: true },
  documents: { proposal: ['TRADE_LICENCE', 'EMPLOYEE_LIST'], claim: ['CLAIM_FORM', 'DISCHARGE_SUMMARY', 'FINAL_BILL'] },
  distribution: { channels: ['DIRECT', 'BROKER'] },
});

function motorComprehensive(o: { code: string; name: { en: string; bn: string }; vehicleClass: 'CAR' | 'MOTORBIKE'; bpsRows: { key: { engineCc: [number, number | null] }; value: number }[]; minPremium: number; maxAge: number; minValue: number; maxValue: number }): ProductDefinitionInput {
  return {
    line: 'MOTOR', code: o.code, name: o.name, takaful: false,
    description: { en: `Own-damage and third-party cover for a private ${o.vehicleClass === 'CAR' ? 'car' : 'motorbike'}. Illustrative tariff.`, bn: `ব্যক্তিগত ${o.vehicleClass === 'CAR' ? 'গাড়ির' : 'মোটরসাইকেলের'} নিজের ও অন্যের ক্ষতির কভার। দৃষ্টান্তমূলক হার।` },
    motor: { coverType: 'COMPREHENSIVE', vehicleClass: o.vehicleClass },
    inputs: [
      { key: 'vehicleValue', label: { en: 'Vehicle value (insured declared value)', bn: 'গাড়ির মূল্য' }, type: 'money', required: true, min: o.minValue, max: o.maxValue },
      { key: 'vehicleAgeYears', label: { en: 'Vehicle age (years)', bn: 'গাড়ির বয়স (বছর)' }, type: 'integer', required: true, min: 0, max: 40 },
      { key: 'engineCc', label: { en: 'Engine capacity (cc)', bn: 'ইঞ্জিন ক্ষমতা (সিসি)' }, type: 'integer', required: true, min: 50, max: 8000 },
      { key: 'usage', label: { en: 'Usage', bn: 'ব্যবহার' }, type: 'enum', required: false, default: 'PRIVATE', options: [{ value: 'PRIVATE', label: { en: 'Private', bn: 'ব্যক্তিগত' } }, { value: 'COMMERCIAL', label: { en: 'Commercial / ride-sharing', bn: 'বাণিজ্যিক / রাইড শেয়ারিং' } }] },
      { key: 'ncbYears', label: { en: 'Claim-free years', bn: 'ক্লেইম-মুক্ত বছর' }, type: 'integer', required: false, default: 0, min: 0, max: 20 },
    ],
    eligibility: [
      { id: 'private_only', when: eq(v('input.usage'), 'COMMERCIAL'), message: { en: 'Commercial and ride-sharing use is not covered by this product.', bn: 'বাণিজ্যিক ও রাইড শেয়ারিংয়ে ব্যবহার এই বীমার আওতায় নেই।' } },
      { id: 'vehicle_too_old', when: gt(v('input.vehicleAgeYears'), o.maxAge), message: { en: `Vehicles older than ${o.maxAge} years cannot be insured.`, bn: `${o.maxAge.toLocaleString('bn-BD')} বছরের বেশি পুরোনো গাড়ির বীমা করা যায় না।` } },
    ],
    coverages: [
      { code: 'OWN_DAMAGE', name: { en: 'Own damage (accident, fire, theft)', bn: 'নিজ ক্ষতি' }, limitFromInput: 'vehicleValue', subLimits: [], deductible: o.vehicleClass === 'CAR' ? taka(5000) : taka(1000), coPayPct: 0, waitingDays: 0, optional: false },
      { code: 'THIRD_PARTY_LIABILITY', name: { en: 'Third-party liability', bn: 'তৃতীয় পক্ষের দায়' }, limit: taka(500000), subLimits: [], deductible: 0, coPayPct: 0, waitingDays: 0, optional: false },
    ],
    exclusions: [
      { code: 'DRINK_DRIVING', text: { en: 'Driving under the influence of alcohol or drugs', bn: 'মদ বা মাদকের প্রভাবে গাড়ি চালানো' } },
      { code: 'NO_LICENCE', text: { en: 'Driver without a valid licence', bn: 'বৈধ লাইসেন্স ছাড়া গাড়ি চালানো' } },
      { code: 'WEAR_TEAR', text: { en: 'Wear and tear, mechanical breakdown', bn: 'স্বাভাবিক ক্ষয় ও যান্ত্রিক ত্রুটি' } },
    ],
    tables: [
      { id: 'rateBps', columns: [{ name: 'engineCc', type: 'range' }], rows: o.bpsRows },
      { id: 'ageLoadPct', columns: [{ name: 'vehicleAgeYears', type: 'range' }], rows: [{ key: { vehicleAgeYears: [0, 5] }, value: 0 }, { key: { vehicleAgeYears: [6, 10] }, value: 10 }, { key: { vehicleAgeYears: [11, null] }, value: 20 }] },
      { id: 'ncbPct', columns: [{ name: 'ncbYears', type: 'range' }], rows: [{ key: { ncbYears: [0, 0] }, value: 0 }, { key: { ncbYears: [1, 1] }, value: 20 }, { key: { ncbYears: [2, 2] }, value: 25 }, { key: { ncbYears: [3, 3] }, value: 35 }, { key: { ncbYears: [4, 4] }, value: 45 }, { key: { ncbYears: [5, null] }, value: 50 }] },
    ],
    rating: { steps: [
      { id: 'base', label: { en: 'Base premium (rate × vehicle value)', bn: 'মূল প্রিমিয়াম' }, expr: bps(v('input.vehicleValue'), { lookup: ['rateBps', v('input.engineCc')] }), show: true },
      { id: 'ageLoad', label: { en: 'Vehicle age loading', bn: 'গাড়ির বয়স লোডিং' }, expr: pct(v('steps.base'), { lookup: ['ageLoadPct', v('input.vehicleAgeYears')] }), show: true },
      { id: 'gross', label: { en: 'Gross premium', bn: 'মোট প্রিমিয়াম' }, expr: add(v('steps.base'), v('steps.ageLoad')) },
      { id: 'ncb', label: { en: 'No-claim bonus discount', bn: 'নো-ক্লেইম ডিসকাউন্ট' }, expr: pct(v('steps.gross'), { lookup: ['ncbPct', v('input.ncbYears')] }), show: true },
      { id: 'netRaw', label: { en: 'Net before minimum', bn: 'সর্বনিম্ন সীমার আগে নিট' }, expr: sub(v('steps.gross'), v('steps.ncb')) },
      { id: 'net', component: 'NET', label: { en: 'Net premium (minimum applies)', bn: 'নিট প্রিমিয়াম' }, expr: { max: [v('steps.netRaw'), o.minPremium] } },
      { id: 'vat', component: 'VAT', label: { en: 'VAT (15%)', bn: 'ভ্যাট (১৫%)' }, expr: pct(v('steps.net'), 15), show: true },
      { id: 'total', label: { en: 'Total payable', bn: 'মোট প্রদেয়' }, expr: add(v('steps.net'), v('steps.vat')) },
    ] },
    underwriting: { rules: [
      { id: 'inspection', when: gt(v('input.vehicleAgeYears'), 10), decision: 'REFER', reason: { en: 'A pre-insurance vehicle inspection is required for vehicles older than 10 years.', bn: '১০ বছরের বেশি পুরোনো গাড়ির জন্য বীমার আগে পরিদর্শন লাগবে।' } },
      ...(o.vehicleClass === 'CAR' ? [{ id: 'high_value', when: gt(v('input.vehicleValue'), taka(10000000)), decision: 'REFER' as const, reason: { en: 'Vehicles valued above Tk 1 crore need underwriter approval.', bn: '১ কোটি টাকার বেশি দামের গাড়িতে আন্ডাররাইটারের অনুমোদন লাগবে।' } }] : []),
    ] },
    lifecycle: { paymentFrequencies: ['ANNUAL'], freeLookDays: 7, graceDays: 15, renewable: true },
    documents: { proposal: ['VEHICLE_REGISTRATION', 'DRIVING_LICENCE', 'VEHICLE_PHOTOS'], claim: ['CLAIM_FORM', 'DRIVING_LICENCE', 'VEHICLE_REGISTRATION', 'DAMAGE_PHOTOS', 'REPAIR_ESTIMATE', 'POLICE_REPORT_IF_THIRD_PARTY'] },
    distribution: { channels: ['DIRECT', 'BROKER', 'BANK'] },
  };
}

export const motorPrivateCar = (): ProductDefinitionInput => motorComprehensive({
  code: 'MOTOR_PRIVATE_CAR_COMP', name: { en: 'Private Car Comprehensive', bn: 'প্রাইভেট কার কম্প্রিহেনসিভ' }, vehicleClass: 'CAR', minPremium: taka(4000), maxAge: 15, minValue: taka(300000), maxValue: taka(20000000),
  bpsRows: [{ key: { engineCc: [0, 1000] }, value: 220 }, { key: { engineCc: [1001, 1500] }, value: 250 }, { key: { engineCc: [1501, 2000] }, value: 280 }, { key: { engineCc: [2001, 3000] }, value: 320 }, { key: { engineCc: [3001, null] }, value: 360 }],
});
export const motorBike = (): ProductDefinitionInput => motorComprehensive({
  code: 'MOTOR_BIKE_COMP', name: { en: 'Motorbike Comprehensive', bn: 'মোটরবাইক কম্প্রিহেনসিভ' }, vehicleClass: 'MOTORBIKE', minPremium: taka(2000), maxAge: 12, minValue: taka(50000), maxValue: taka(1000000),
  bpsRows: [{ key: { engineCc: [0, 125] }, value: 300 }, { key: { engineCc: [126, 250] }, value: 350 }, { key: { engineCc: [251, null] }, value: 420 }],
});

export const motorLiability = (): ProductDefinitionInput => ({
  line: 'MOTOR', code: 'MOTOR_LIABILITY', name: { en: 'Motor Liability (third-party)', bn: 'মোটর লায়াবিলিটি (থার্ড-পার্টি)' }, takaful: false,
  description: { en: 'Third-party liability only. Flat tariff by vehicle class and engine size. Illustrative.', bn: 'শুধু অন্যের ক্ষতির দায়। গাড়ির ধরন ও ইঞ্জিন অনুযায়ী নির্দিষ্ট হার। দৃষ্টান্তমূলক।' },
  motor: { coverType: 'LIABILITY', vehicleClass: 'CAR' },
  inputs: [
    { key: 'vehicleClass', label: { en: 'Vehicle type', bn: 'যানবাহনের ধরন' }, type: 'enum', required: true, options: [{ value: 'CAR', label: { en: 'Car / jeep / microbus', bn: 'কার / জিপ / মাইক্রোবাস' } }, { value: 'MOTORBIKE', label: { en: 'Motorbike', bn: 'মোটরসাইকেল' } }] },
    { key: 'engineCc', label: { en: 'Engine capacity (cc)', bn: 'ইঞ্জিনের ক্ষমতা (সিসি)' }, type: 'integer', required: true, min: 50, max: 8000 },
  ],
  eligibility: [],
  coverages: [{ code: 'THIRD_PARTY_LIABILITY', name: { en: 'Third-party death, injury and property damage', bn: 'অন্যের মৃত্যু, আঘাত ও সম্পত্তির ক্ষতি' }, limit: taka(500000), subLimits: [], deductible: 0, coPayPct: 0, waitingDays: 0, optional: false }],
  exclusions: [{ code: 'OWN_DAMAGE', text: { en: 'Damage to your own vehicle is not covered', bn: 'নিজের গাড়ির ক্ষতি এই বীমার আওতায় নেই' } }, { code: 'NO_LICENCE', text: { en: 'Driver without a valid licence', bn: 'বৈধ লাইসেন্স ছাড়া গাড়ি চালানো' } }],
  tables: [{ id: 'flat', columns: [{ name: 'vehicleClass', type: 'exact' }, { name: 'engineCc', type: 'range' }], rows: [
    { key: { vehicleClass: 'CAR', engineCc: [0, 1500] }, value: taka(3500) }, { key: { vehicleClass: 'CAR', engineCc: [1501, 2500] }, value: taka(4800) }, { key: { vehicleClass: 'CAR', engineCc: [2501, null] }, value: taka(6200) },
    { key: { vehicleClass: 'MOTORBIKE', engineCc: [0, 125] }, value: taka(900) }, { key: { vehicleClass: 'MOTORBIKE', engineCc: [126, 250] }, value: taka(1300) }, { key: { vehicleClass: 'MOTORBIKE', engineCc: [251, null] }, value: taka(1900) },
  ] }],
  rating: { steps: [
    { id: 'net', component: 'NET', label: { en: 'Liability premium', bn: 'দায় প্রিমিয়াম' }, expr: { lookup: ['flat', v('input.vehicleClass'), v('input.engineCc')] }, show: true },
    { id: 'vat', component: 'VAT', label: { en: 'VAT (15%)', bn: 'ভ্যাট (১৫%)' }, expr: pct(v('steps.net'), 15), show: true },
    { id: 'total', label: { en: 'Total payable', bn: 'মোট দেয়' }, expr: add(v('steps.net'), v('steps.vat')) },
  ] },
  underwriting: { rules: [] },
  lifecycle: { paymentFrequencies: ['ANNUAL'], freeLookDays: 7, graceDays: 0, renewable: true },
  documents: { proposal: ['VEHICLE_REGISTRATION', 'DRIVING_LICENCE'], claim: ['CLAIM_FORM', 'POLICE_REPORT', 'THIRD_PARTY_DOCUMENTS'] },
  distribution: { channels: ['DIRECT', 'BROKER', 'BANK'] },
});

export const termLifeSecure = (): ProductDefinitionInput => ({
  line: 'LIFE', code: 'TERM_LIFE_SECURE', name: { en: 'Term Life Secure', bn: 'টার্ম লাইফ সিকিউর' }, takaful: false,
  description: { en: 'Pure protection: a lump sum to your nominees if you pass away during the term. Illustrative tariff.', bn: 'শুধু সুরক্ষা: মেয়াদের মধ্যে মৃত্যু হলে নমিনি এককালীন টাকা পান। দৃষ্টান্তমূলক হার।' },
  life: { minAge: 18, maxAge: 60, minSumAssured: taka(500000), maxSumAssured: taka(10000000), minTermYears: 5, maxTermYears: 30 },
  inputs: [
    { key: 'age', label: { en: 'Age at entry', bn: 'প্রবেশকালীন বয়স' }, type: 'integer', required: true, min: 0, max: 100 },
    { key: 'sumAssured', label: { en: 'Sum assured', bn: 'বিমাকৃত অঙ্ক' }, type: 'money', required: true, min: taka(500000), max: taka(10000000) },
    { key: 'termYears', label: { en: 'Policy term (years)', bn: 'মেয়াদ (বছর)' }, type: 'integer', required: true, min: 1, max: 50 },
    { key: 'smoker', label: { en: 'Smoker', bn: 'ধূমপায়ী' }, type: 'boolean', required: false, default: false },
  ],
  eligibility: [
    { id: 'age_range', when: or(lt(v('input.age'), 18), gt(v('input.age'), 60)), message: { en: 'Entry age must be 18 to 60.', bn: 'প্রবেশকালীন বয়স ১৮ থেকে ৬০ হতে হবে।' } },
    { id: 'term_range', when: or(lt(v('input.termYears'), 5), gt(v('input.termYears'), 30)), message: { en: 'Term must be 5 to 30 years.', bn: 'মেয়াদ ৫ থেকে ৩০ বছর হতে হবে।' } },
    { id: 'age_plus_term', when: gt(add(v('input.age'), v('input.termYears')), 70), message: { en: 'Age plus term must not exceed 70.', bn: 'বয়স ও মেয়াদ মিলিয়ে ৭০ বছরের বেশি হওয়া যাবে না।' } },
  ],
  coverages: [{ code: 'DEATH', name: { en: 'Death benefit', bn: 'মৃত্যু সুবিধা' }, limitFromInput: 'sumAssured', subLimits: [], deductible: 0, coPayPct: 0, waitingDays: 0, optional: false }],
  exclusions: [{ code: 'SUICIDE_1Y', text: { en: 'Suicide within the first policy year', bn: 'পলিসির প্রথম বছরে আত্মহত্যা' } }, { code: 'NON_DISCLOSURE', text: { en: 'Material non-disclosure at application', bn: 'আবেদনে গুরুত্বপূর্ণ তথ্য গোপন করা' } }],
  tables: [
    { id: 'ratePerThousand', columns: [{ name: 'age', type: 'range' }], rows: [{ key: { age: [18, 30] }, value: 180 }, { key: { age: [31, 40] }, value: 260 }, { key: { age: [41, 50] }, value: 520 }, { key: { age: [51, 60] }, value: 1150 }] },
    { id: 'termFactorPct', columns: [{ name: 'termYears', type: 'range' }], rows: [{ key: { termYears: [5, 10] }, value: 100 }, { key: { termYears: [11, 20] }, value: 105 }, { key: { termYears: [21, 30] }, value: 112 }] },
  ],
  rating: { steps: [
    { id: 'base', label: { en: 'Base premium (rate per Tk 1,000 × sum assured)', bn: 'মূল প্রিমিয়াম (প্রতি ১,০০০ টাকায় হার × বীমা অঙ্ক)' }, expr: { round: [mul({ '/': [v('input.sumAssured'), 100000] }, { lookup: ['ratePerThousand', v('input.age')] })] }, show: true },
    { id: 'termAdj', label: { en: 'Term-adjusted premium', bn: 'মেয়াদ অনুযায়ী প্রিমিয়াম' }, expr: pct(v('steps.base'), { lookup: ['termFactorPct', v('input.termYears')] }), show: true },
    { id: 'smokerLoad', label: { en: 'Smoker loading (50%)', bn: 'ধূমপায়ীর জন্য বাড়তি (৫০%)' }, expr: iff(v('input.smoker'), pct(v('steps.termAdj'), 50), 0), show: true },
    { id: 'fee', label: { en: 'Policy fee', bn: 'পলিসি ফি' }, expr: taka(500), show: true },
    { id: 'net', component: 'NET', label: { en: 'Net premium', bn: 'নিট প্রিমিয়াম' }, expr: add(v('steps.termAdj'), v('steps.smokerLoad'), v('steps.fee')) },
    { id: 'total', label: { en: 'Total payable (annual; no VAT in this illustration)', bn: 'মোট দেয় (বার্ষিক; এই উদাহরণে ভ্যাট নেই)' }, expr: v('steps.net') },
  ] },
  underwriting: { rules: [
    { id: 'large_sum', when: gt(v('input.sumAssured'), taka(5000000)), decision: 'REFER', reason: { en: 'Sum assured above Tk 50 lakh requires full medical underwriting.', bn: '৫০ লাখ টাকার বেশি বীমা অঙ্কে পূর্ণ চিকিৎসা যাচাই লাগবে।' } },
    { id: 'smoker_medium_sum', when: and(v('input.smoker'), gt(v('input.sumAssured'), taka(2000000))), decision: 'REFER', reason: { en: 'Smokers above Tk 20 lakh require medical review.', bn: 'ধূমপায়ীদের ২০ লাখ টাকার বেশি কভারে চিকিৎসা যাচাই লাগবে।' } },
  ] },
  lifecycle: { paymentFrequencies: ['ANNUAL', 'SEMI_ANNUAL', 'MONTHLY'], freeLookDays: 15, graceDays: 30, renewable: false },
  documents: { proposal: [...PROPOSAL_DOCS, 'NOMINEE_DETAILS'], claim: ['CLAIM_FORM', 'DEATH_CERTIFICATE', 'NOMINEE_NID', 'POLICY_DOCUMENT'] },
  distribution: { channels: ['DIRECT', 'AGENT', 'BANK'] },
});

const H = { age: 35, plan: 'SILVER' };
interface ClimateSeed { code: string; name: { en: string; bn: string }; about: { en: string; bn: string }; areaInput: string; areaLabel: { en: string; bn: string }; areas: { code: string; en: string; bn: string; station: string; lines: Record<string, number>; floodedPct?: number; history: { years: number; crossed: number }; rateBps: number }[]; exclusion: { en: string; bn: string }; climate: Omit<Extract<ProductDefinitionInput, { line: 'CLIMATE' }>['climate'], 'areas' | 'areaInput'> }
/** Invented places, stations, lines, histories and prices. An actuary and an official data source replace them before real use. */
const FLOOD_CASH: ClimateSeed = {
  code: 'FLOOD_CASH', name: { en: 'Flood Cash', bn: 'বন্যা ক্যাশ' }, about: { en: 'Pays a fixed amount when the river crosses the agreed line. No claim form, no survey.', bn: 'নদীর পানি নির্ধারিত সীমা পার হলে নির্দিষ্ট টাকা দেয়। কোনো ফর্ম বা জরিপ লাগে না।' },
  areaInput: 'riverArea', areaLabel: { en: 'Flood: which area do you live in?', bn: 'বন্যা: আপনি কোন এলাকায় থাকেন?' },
  areas: [
    { code: 'NODIPUR', en: 'Nodipur', bn: 'নদীপুর', station: 'RIVER_NODIPUR', lines: { WARNING: 850, FLOOD: 850 }, floodedPct: 30, history: { years: 20, crossed: 3 }, rateBps: 800 },
    { code: 'CHAR_SONALI', en: 'Char Sonali', bn: 'চর সোনালি', station: 'RIVER_SONALI', lines: { WARNING: 780, FLOOD: 780 }, floodedPct: 30, history: { years: 20, crossed: 5 }, rateBps: 1100 },
  ],
  exclusion: { en: 'Damage from rain or a flood that stays below the line. You can have damage and get nothing', bn: 'বৃষ্টি বা সীমার নিচে থাকা বন্যার ক্ষতি। আপনার ক্ষতি হলেও টাকা না পেতে পারেন' },
  climate: { danger: 'FLOOD', waitingDays: 10, season: { from: '06-15', to: '10-15' }, minDaysLeft: 45, stopSalesWithin: 100, minSources: 1, maxAgeHours: 48, stages: [
    { code: 'WARNING', name: { en: 'The river is forecast to cross the line', bn: 'পূর্বাভাস বলছে নদী সীমা পার হবে' }, when: 'FORECAST', sharePct: 40, release: 'TWO_PEOPLE' },
    { code: 'FLOOD', name: { en: 'The river has crossed the line and land is under water', bn: 'নদী সীমা পার হয়েছে এবং জমি পানির নিচে' }, when: 'MEASURED', sharePct: 60, release: 'TWO_PEOPLE' } ] },
};
const QUAKE_CASH: ClimateSeed = {
  code: 'DHAKA_QUAKE_CASH', name: { en: 'Dhaka Quake Cash', bn: 'ঢাকা ভূমিকম্প ক্যাশ' }, about: { en: 'Pays a fixed amount after strong shaking in your part of Dhaka. The first part comes by itself.', bn: 'ঢাকায় আপনার এলাকায় প্রবল কম্পনের পর নির্দিষ্ট টাকা দেয়। প্রথম অংশ নিজে থেকেই আসে।' },
  areaInput: 'cityArea', areaLabel: { en: 'Earthquake: which part of Dhaka do you live in?', bn: 'ভূমিকম্প: আপনি ঢাকার কোন অংশে থাকেন?' },
  areas: [
    { code: 'DHAKA_NORTH', en: 'Dhaka North', bn: 'ঢাকা উত্তর', station: 'SHAKE_DHAKA_NORTH', lines: { FIRST: 70, REST: 70 }, history: { years: 50, crossed: 0 }, rateBps: 200 },
    { code: 'DHAKA_SOUTH', en: 'Dhaka South', bn: 'ঢাকা দক্ষিণ', station: 'SHAKE_DHAKA_SOUTH', lines: { FIRST: 70, REST: 70 }, history: { years: 50, crossed: 0 }, rateBps: 220 },
  ],
  exclusion: { en: 'Shaking below the line. You can have damage and get nothing', bn: 'সীমার নিচের কম্পন। আপনার ক্ষতি হলেও টাকা না পেতে পারেন' },
  climate: { danger: 'EARTHQUAKE', waitingDays: 3, season: null, stopSalesWithin: 20, minSources: 2, maxAgeHours: 72, stages: [
    { code: 'FIRST', name: { en: 'Strong shaking, seen by two independent sources', bn: 'প্রবল কম্পন, দুটি আলাদা উৎসে ধরা পড়েছে' }, when: 'MEASURED', sharePct: 30, release: 'SIGNED_PLAN' },
    { code: 'REST', name: { en: 'The shaking is confirmed after checking', bn: 'যাচাইয়ের পর কম্পন নিশ্চিত হয়েছে' }, when: 'MEASURED', sharePct: 70, release: 'TWO_PEOPLE' } ] },
};
function climate(o: ClimateSeed): ProductDefinitionInput {
  const sums = { T5: taka(5000), T10: taka(10000), T20: taka(20000) };
  return {
    line: 'CLIMATE', code: o.code, name: o.name, description: o.about,
    inputs: [
      { key: o.areaInput, label: o.areaLabel, type: 'enum', options: o.areas.map((a) => ({ value: a.code, label: { en: a.en, bn: a.bn } })) },
      { key: 'payout', label: { en: 'Amount you get', bn: 'আপনি যে টাকা পাবেন' }, type: 'enum', default: 'T10', options: [{ value: 'T5', label: { en: 'Tk 5,000', bn: '৳৫,০০০' } }, { value: 'T10', label: { en: 'Tk 10,000', bn: '৳১০,০০০' } }, { value: 'T20', label: { en: 'Tk 20,000', bn: '৳২০,০০০' } }] },
      { key: 'families', label: { en: 'Families', bn: 'পরিবার' }, type: 'integer', min: 1, max: 5000, default: 1, hidden: true },
    ],
    coverages: [{ code: 'FIXED_CASH', name: { en: 'Fixed cash for each family', bn: 'প্রতি পরিবারের জন্য নির্দিষ্ট টাকা' }, limitBy: { input: 'payout', values: sums } }],
    exclusions: [{ code: 'BELOW_LINE', text: o.exclusion }],
    tables: [
      { id: 'sum', columns: [{ name: 'payout', type: 'exact' }], rows: Object.entries(sums).map(([k, value]) => ({ key: { payout: k }, value })) },
      { id: 'rate', columns: [{ name: 'area', type: 'exact' }], rows: o.areas.map((a) => ({ key: { area: a.code }, value: a.rateBps })) },
    ],
    rating: { steps: [
      { id: 'net', label: { en: 'Price before VAT', bn: 'ভ্যাটের আগে দাম' }, expr: mul(bps({ lookup: ['sum', v('input.payout')] }, { lookup: ['rate', v(`input.${o.areaInput}`)] }), v('input.families')), show: true, component: 'NET' },
      { id: 'vat', label: { en: 'VAT 15%', bn: 'ভ্যাট ১৫%' }, expr: pct(v('steps.net'), 15), show: true, component: 'VAT' },
      { id: 'total', label: { en: 'Total', bn: 'মোট' }, expr: add(v('steps.net'), v('steps.vat')), show: true },
    ] },
    lifecycle: { paymentFrequencies: ['ANNUAL'], freeLookDays: 15, graceDays: 0, renewable: false },
    documents: { proposal: [], claim: [] }, distribution: { channels: ['DIRECT'] },
    climate: { ...o.climate, areaInput: o.areaInput, areas: o.areas.map((a) => ({ code: a.code, station: a.station, lines: a.lines, history: a.history, ...(a.floodedPct ? { floodedPct: a.floodedPct } : {}) })) },
  };
}

export const SEED_PRODUCTS: SeedProduct[] = [
  { tenantCode: 'ALPHA', definition: healthFamilyShield(), tests: [
    { name: 'Single 35, Silver', input: H, expect: { status: 'OK', total: 954500, steps: { base: 830000, vat: 124500 }, decision: 'ACCEPT' } },
    { name: 'Family with smoker loading', input: { ...H, spouse: true, children: 2, smoker: true }, expect: { total: 2963723, steps: { spouseLoad: 747000, childLoad: 664000, gross: 2241000, smokerLoad: 336150, net: 2577150, vat: 386573 } } },
    { name: 'Age 58 needs medical review', input: { age: 58, plan: 'SILVER' }, expect: { total: 1840000, decision: 'REFER' } },
    { name: 'Age 17 is ineligible', input: { age: 17, plan: 'SILVER' }, expect: { status: 'INELIGIBLE', violations: ['age_range'] } },
  ] },
  { tenantCode: 'ALPHA', definition: groupHealthBasic(), tests: [
    { name: '100 employees, avg 35, Basic: 5% volume discount', input: { employees: 100, avgAge: 35, plan: 'BASIC' }, expect: { steps: { perHead: 310000, gross: 31000000, discount: 1550000, net: 29450000, vat: 4417500 }, total: 33867500 } },
    { name: '20 employees get no discount', input: { employees: 20, avgAge: 25, plan: 'STANDARD' }, expect: { steps: { gross: 8400000, discount: 0 }, total: 9660000 } },
  ] },
  { tenantCode: 'ALPHA', definition: motorPrivateCar(), tests: [
    { name: 'Tk 20 lakh, 1500cc, 3 yrs, 2 claim-free years', input: { vehicleValue: 200000000, engineCc: 1500, vehicleAgeYears: 3, ncbYears: 2 }, expect: { steps: { base: 5000000, ncb: 1250000, net: 3750000, vat: 562500 }, total: 4312500, decision: 'ACCEPT' } },
    { name: 'Old car is loaded and referred for inspection', input: { vehicleValue: 100000000, engineCc: 1800, vehicleAgeYears: 12 }, expect: { steps: { base: 2800000, ageLoad: 560000, vat: 504000 }, total: 3864000, decision: 'REFER' } },
    { name: 'Minimum premium applies', input: { vehicleValue: 30000000, engineCc: 800, vehicleAgeYears: 0, ncbYears: 5 }, expect: { steps: { netRaw: 330000, net: 400000, vat: 60000 }, total: 460000 } },
    { name: 'Commercial use is ineligible', input: { vehicleValue: 200000000, engineCc: 1500, vehicleAgeYears: 3, usage: 'COMMERCIAL' }, expect: { status: 'INELIGIBLE', violations: ['private_only'] } },
  ] },
  { tenantCode: 'ALPHA', definition: motorLiability(), tests: [
    { name: 'Car 1300cc', input: { vehicleClass: 'CAR', engineCc: 1300 }, expect: { steps: { net: 350000, vat: 52500 }, total: 402500 } },
    { name: 'Motorbike 150cc', input: { vehicleClass: 'MOTORBIKE', engineCc: 150 }, expect: { total: 149500 } },
  ] },
  { tenantCode: 'ALPHA', definition: motorBike(), tests: [
    { name: 'Tk 2 lakh, 150cc, 2 yrs', input: { vehicleValue: 20000000, engineCc: 150, vehicleAgeYears: 2 }, expect: { steps: { base: 700000, net: 700000, vat: 105000 }, total: 805000 } },
  ] },
  { tenantCode: 'ALPHA', definition: climate(FLOOD_CASH), tests: [
    { name: 'Tk 10,000, one family, Nodipur', input: { riverArea: 'NODIPUR', payout: 'T10', families: 1 }, expect: { steps: { net: 80000, vat: 12000 }, total: 92000 } },
    { name: 'Tk 20,000, 100 families, Char Sonali', input: { riverArea: 'CHAR_SONALI', payout: 'T20', families: 100 }, expect: { steps: { net: 22000000 }, total: 25300000 } },
  ] },
  { tenantCode: 'ALPHA', definition: climate(QUAKE_CASH), tests: [
    { name: 'Tk 20,000, one family', input: { cityArea: 'DHAKA_NORTH', payout: 'T20', families: 1 }, expect: { steps: { net: 40000, vat: 6000 }, total: 46000 } },
  ] },
  { tenantCode: 'BETA', definition: termLifeSecure(), tests: [
    { name: 'Age 30, Tk 25 lakh, 20 years', input: { age: 30, sumAssured: 250000000, termYears: 20 }, expect: { steps: { base: 450000, termAdj: 472500, net: 522500 }, total: 522500, decision: 'ACCEPT' } },
    { name: 'Smoker above Tk 20 lakh is referred', input: { age: 30, sumAssured: 250000000, termYears: 20, smoker: true }, expect: { steps: { smokerLoad: 236250 }, total: 758750, decision: 'REFER' } },
    { name: 'Age plus term over 70 is ineligible', input: { age: 45, sumAssured: 250000000, termYears: 30 }, expect: { status: 'INELIGIBLE', violations: ['age_plus_term'] } },
  ] },
  { tenantCode: 'BETA', definition: healthFamilyCare(), tests: [
    { name: 'Single 35, Silver (8% cheaper, 90-day waiting)', input: H, expect: { steps: { base: 763600, vat: 114540 }, total: 878140 } },
  ] },
];
