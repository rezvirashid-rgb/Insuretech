# Regulatory matrix (working document)

Status: **unverified**. Every row is based on public news; confirm with primary sources and counsel.

| Area | Authority | Finding (Dec 2026, secondary sources) | Platform design response | Verified? |
|---|---|---|---|---|
| Insurer / intermediary licensing | IDRA (Insurance Act 2010) | Commission only to licensed agents/brokers | Commission engine blocks unlicensed payees | No |
| Non-life agents | IDRA | Individual non-life agent licences scrapped from 1 Jan 2026 | Non-life channels: direct, broker, corporate agent (bank) only | No |
| Digital distribution / sandbox | IDRA | Regulatory Sandbox Guideline 2023; BASIS eligibility certificate | Plan sandbox pilot with a design-partner insurer | No |
| Policy registry / e-receipts | IDRA (UMP -> IIMS) | E-receipts mandatory; premium accepted only after data sent to UMP; unique policy IDs planned | Regulator Gateway adapter; configurable pre-condition | No |
| e-KYC / AML | BFIU / Bangladesh Bank | e-KYC guidelines for insurers (Mar 2026), tiered, deadline 31 Dec 2026 | Tiered KYC engine keyed by product + sum insured | No |
| Bancassurance | Bangladesh Bank + IDRA | Banks act as corporate agents; insurer remains responsible for claims | Bank RM role has no claims authority | No |
| Payments / MFS | Bangladesh Bank | MFS premium collection and B2P disbursement permitted categories | Insurer is merchant of record; separate collection and disbursement rails | No |
| Data protection | PDPO 2025 (No. 61) as amended 2026 (No. 23) | Localisation limited to restricted personal data and CII | Data classification, consent ledger, synthetic data only in POC | No |
| NID verification | Election Commission / Porichoy | Access reportedly limited to regulated entities | Adapter; use insurer's access or licensed KYC provider | No |
| Motor | Road Transport Act 2018 / IDRA | Third-party cover not mandatory; Motor Liability pilot Aug 2025 | Mandate modelled as product configuration | No |
| Health / TPA | IDRA | TPAs reportedly not authorised; insurers handle claims in-house | Rokkhok is not a TPA; insurer adjudicates | No |
