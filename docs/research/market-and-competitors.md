# Market and competitor research (Dec 2026)

> Secondary sources only (news, vendor pages). Verify every regulatory fact with the primary regulator before relying on it.

## Market research: what we learned and what changes in the plan

### 1.1 Bangladesh market facts that shape the product

| Finding | Implication for Rokkhok |
|---|---|
| Insurance penetration is about 0.4–0.5% of GDP. Most local insurtechs are aggregators. | Differentiate on **claims and the insurer core**, not on comparison. |
| **Claims are the industry's biggest problem.** Settlement in 2025: life about 66.5%, non-life about 28.5%. About Tk 70bn of claims are outstanding. IDRA calls claims settlement its top priority. | **Claims transparency and turnaround (TAT) is the headline value proposition.** Build SLA timers, settlement-ratio dashboards and regulator-ready claims reports. |
| An IDRA directive (Oct 2026, single trade source) links insurer claims-settlement speed to how soon brokers can write new business. | Insurers now have a commercial reason to fix claims speed. This strengthens the pitch. |
| **Non-life individual agent licences were scrapped from 1 Jan 2026.** Commissions are allowed only to licensed agents and brokers. | The commission engine must be **regulation-aware per line**. Life agents continue. Non-life goes through direct, broker and corporate-agent (bank) channels. Rokkhok cannot earn non-life commission without a licence. |
| IDRA's UMP has become **IIMS**. Premiums are accepted only after the data is sent to UMP. **E-receipts are mandatory.** Unique Policy and Cover IDs are planned. The Bima Tathya app lets policyholders verify policies. | Build a **Regulator Gateway adapter** (mocked in the POC): register policy → get unique ID → issue e-receipt → sync. Insurers get "compliance by default". |
| **BFIU e-KYC guidelines for insurers (Mar 2026)** are tiered (e.g. simplified for life sum assured up to Tk 20 lakh). The implementation deadline is **31 Dec 2026**. | Tiered e-KYC engine: the KYC tier is chosen by product and sum insured. This is a timely selling point. |
| Banks can act as **corporate agents** (bancassurance guideline, Dec 2023). The insurer remains solely responsible for claim settlement. | Bank RM portal and corporate-agent role. Claims always route to the insurer. |
| **TPAs are reportedly not authorised in Bangladesh.** Insurers handle health claims in-house. Health insurance is mostly *group* cover attached to life insurers. | Rokkhok is **not a TPA**. The hospital portal is an insurer-controlled tool, and adjudication stays with the insurer. **Group health must be in scope.** |
| Motor third-party insurance has **not been mandatory** since the Road Transport Act 2018. IDRA piloted "Motor Liability Insurance" in Aug 2025, with weak uptake. Making it mandatory again is being discussed. | Motor POC = **comprehensive/own-damage + Motor Liability**. The product engine must handle a future compulsory regime as configuration. |
| **Personal Data Protection Ordinance 2025** (No. 61), amended Feb 2026 (No. 23): localisation now limited to "restricted" personal data and critical information infrastructure. | Data classification from day one (health and NID data = sensitive), a consent ledger, and a deployment option in Bangladesh. The POC uses **synthetic data only**. |
| **IDRA Regulatory Sandbox Guideline 2023**: startups apply with a BASIS eligibility certificate. It covers product, digital marketing, claims and underwriting testing. | A pilot path: POC → sandbox application with a design-partner insurer. |
| Porichoy (the Election Commission NID gateway) is reportedly licensed mainly to Bangladesh Bank-regulated entities and PSOs. | NID verification goes through the **insurer's** access or a licensed KYC provider. Build an adapter, never a hard dependency. |
| MFS (bKash/Nagad) premium collection is permitted. bKash offers tokenized checkout, refunds and B2C payout APIs. | A Payment Orchestration adapter per provider. Funds always settle to **insurer merchant accounts**. |
| Many Bangladeshi insurers are **Islamic (Takaful)**. | The product model must allow Takaful fields (participant fund, wakalah fee, surplus). Model them in the POC, build them in the MVP. |

### 1.2 Competitive landscape (Bangladesh)

| Player | Model | What we learn and how we differ |
|---|---|---|
| **Labaid InsureTech** (Apr 2026) | Hospital-group-backed multi-line app: e-KYC, cashless care, online claims, AI fraud detection; partners include Pragati and Chartered Life | Closest competitor, and proof the market is ready. We differ by being **insurer-neutral infrastructure** (core + claims + compliance for any insurer and any hospital), not a single hospital group's channel. |
| **Waadaa.Insure** | Digital marketplace; partners include Guardian Life, Green Delta and Aunkur (agri data) | *Probably the "Wadaal" in the handwritten notes.* An aggregator with no core. |
| **Chhaya** | Embedded microinsurance via MFIs and remittance providers | Embedded distribution works in Bangladesh. Our partner API should support it. |
| Bimafy, Milvik/BIMA, Surokkha, GoodHope | Aggregators and microinsurance | Comparison alone is commoditised. |
| Insurers' own digital efforts (Guardian Life, Green Delta, MetLife) | Insurer apps | Potential **customers** for the system-of-engagement model. |

### 1.3 Global reference platforms and what we borrow

| Reference | What to borrow |
|---|---|
| **Socotra / Guidewire / Duck Creek / EIS** (cloud cores) | Configuration-driven products with **product inheritance** (base product → variants). API-first core. Separate Policy, Billing and Claims domains with shared data. |
| **openIMIS** (open-source health insurance management) | Health-facility claim submission, claim review with an optional AI anomaly module, a FHIR claims API, and facility-scoped access. A good domain reference for health claims. |
| **NHCX (India)** | **FHIR-based** exchange for eligibility, pre-auth and claims between hospitals and insurers. Lesson: *hospital onboarding is the bottleneck*, so offer a zero-integration web portal first and an API second. |
| **Bima Sugam (India)** | Regulator-led marketplace plus an e-insurance account per citizen. Lesson: if IDRA builds national rails, Rokkhok must **connect to them**, not compete with them. This validates the Universal Customer ID. |
| **Policybazaar / PB Partners** | Marketplace plus an agent platform-as-a-service. Claims assistance is the main trust driver. |
| **bolttech** | An embedded API that covers the **full loop** (quote → bind → pay → service → claim), not only distribution. |
| **Lemonade** | AI straight-through processing for simple claims with a low expense ratio. We copy the *pattern* but keep insurer approval, per the brainstorm and Bangladeshi rules. |
| **Ping An / ZhongAn** | Ecosystem value-added services (health services around insurance). This is our VAS layer later. |

---


## Research sources (selected)
- Bangladesh market: Labaid InsureTech launch (fintech.global, The Daily Star, Apr 2026); Chhaya (Future Startup, Feb 2025); Waadaa.Insure partnerships (TBS, The Financial Express); BD insurtech overview (Business Inspection BD).
- Regulation: IDRA sandbox guideline 2023 (The Daily Star, The Financial Express, New Age); UMP/IIMS and e-receipts (The Financial Express, Asia Insurance Review); non-life agent licences and commissions scrapped (TBS, Asia Insurance Review, Jan 2026); broker cooling-off directive (Insurance Business Mag, Oct 2026); claims settlement data (The Financial Express, Insurance Business Mag); BFIU e-KYC guidelines (BSS, Mar 2026); bancassurance (Bangladesh Bank via BusinessPost, The Daily Star, Milliman); PDPO 2025 and the 2026 amendment (The Daily Star, Digital Policy Alert, BD-SCL); motor liability status (TBS, Prothom Alo).
- Global: Bima Sugam (Business Standard, Tata AIA); NHCX (Wikipedia, PIB, Outlook); Da Vinci PAS FHIR IG (HL7); Socotra; openIMIS docs; Policybazaar/PB Partners; bolttech and Lemonade analyses (Sacra, bolttech).

