# Phase 5: motor and life claims, fraud signals, complaints

Status: complete. Synthetic data only.

## Built
- Tables (RLS): `survey_assignment`, `garage_estimate`, `fraud_signal`, `complaint`. Migration `20261217090000_motor_life_fraud_complaints`.
- **Motor** (`MotorLifeService`): customer FNOL with photos (SHA-256 and perceptual hash), location and a chosen garage; round-robin surveyor assignment by the insurer; geotagged surveyor report; garage estimate (parts and labour). When both exist the claim is finalised: own damage is assessed on min(estimate, surveyor assessment), less the deductible; estimates more than 20% above the survey raise `TARIFF_OUTLIER`; a labour line above Tk 15,000 raises `LABOUR_OUTLIER`. Approval then follows the normal authority matrix and the payout goes to the garage.
- **Life death claim**: a registered nominee files by policy number and nominee name. Checklist: death certificate, nominee NID, claim form. Death within 730 days of the start date is contestable and needs an investigation (cleared or repudiated) before approval. Approval levels: claims manager then executive. The payout is split by nominee share; the remainder goes to the last nominee so the parts always sum to the benefit.
- **Fraud signals** (`FraudService`, explainable, never auto-reject): `DUPLICATE_DOCUMENT` (HIGH), `PHOTO_REUSE` (HIGH), `PHOTO_SIMILAR` (MEDIUM, Hamming distance 4 or less), `SHARED_PAYOUT_ACCOUNT` (HIGH), `EARLY_CLAIM` (MEDIUM, within 30 days of the start), `FREQUENT_CLAIMANT` (MEDIUM), plus the motor outliers. An open HIGH signal blocks approval unless the approver records an override note (at least 10 characters, audited). A manager or compliance officer resolves signals (false positive or confirmed).
- **Complaints**: raised by the customer against a claim or policy; SLA hours per level are 72, 48 and 24; escalation is manual or automatic (`escalate-overdue`, which uses the business clock); level 3 can only be resolved by an executive or a compliance officer. A complaint on a rejected claim marks the claim as an appeal.
- A claims manager can now reject a claim that is still under review (before approval tasks exist).
- API additions: `/v1/me/motor-claims`, `/v1/me/death-claims`, `/v1/me/garages`, `/v1/me/complaints`, `/v1/surveyor/*`, `/v1/garage/*`, `/v1/tenant/fraud/*`, `/v1/tenant/complaints/*`, `/v1/tenant/claims/:id/{assign-survey,investigation}`.
- Web: `/claims` (customer: motor FNOL, death claim, complaints), `/portal/partner` (surveyor and garage queues), `/portal/complaints` (complaints and fraud queue), fraud signals, override note, survey assignment and investigation buttons on `/portal/claims`.
- Seed personas 22 to 25: Beta claims manager, CEO, finance maker and finance checker (life is sold by Beta).
- Motor proposals now require `insured.registration` and `insured.chassis`.

## Fixes found on the way
- The audit hash treated an `undefined` key as `null`, which no longer matched after the JSON round trip (chain showed as broken). Keys with `undefined` values are now skipped.
- Some earlier tests assumed global claim counts; they are now robust to other files' data.

## Verification
API tests 81 pass, twice in a row (12 new: motor flow with tariff outlier and garage payout, photo reuse plus override, life contestable investigation, two-level approval and 60/40 split, repudiation, complaint on a rejected claim, SLA escalation by time travel, tenant isolation). `e2e/phase5.cjs` passes with no page errors and no failed requests.

## Known gaps
- Photos are hashed from file names in the demo UI; no real upload, EXIF or image analysis.
- Surveyor assignment ignores geography (least-loaded firm only). No offline mode for the surveyor page yet.
- No salvage, total-loss or third-party liability claim flow; no reserves.
- Investigations are a single note and outcome; no investigator assignment or evidence list.
- Complaint SLA hours and the contestability window are constants, not per-insurer configuration.
