# Demo script v1 (20 minutes, insurer audience)

All people, insurers, hospitals and garages are fictional; all data is synthetic. Rates are illustrative, not actuarial.

**Before you start:** `POST /v1/demo/reset` (or Demo Director → Reset world, under 1 second). Log in with OTP `123456` (demo mode). Persona numbers are in `docs/phase-1.md` (mobile `01700000NNN`, e.g. `01700000019` is Rahima).

| # | Min | Story | Persona (mobile) | Where | Proof point |
|---|-----|-------|------------------|-------|-------------|
| 1 | 0–3 | **Launch a product without code.** Clone Family Health Shield into a "Women Plus" variant, add maternity, run test cases, submit; the Head of Underwriting approves (maker ≠ checker); it is quotable. | Product manager (03), Head of UW (04) | `/portal/products` | No deployment, versioned, tested |
| 2 | 3–6 | **Rahima buys family health in Bangla.** AI assistant, compare insurers (settlement stats shown), e-KYC, bKash-style payment, e-policy, e-card, e-receipt, regulator ID. | Rahima (19) | `/shop`, `/buy` | Purchase in under 5 minutes |
| 3 | 6–9 | **Cashless at the hospital.** QR eligibility → pre-auth → manager approves (above the officer's Tk 50k limit) → final bill, rules cut ineligible items, Document AI flags a total mismatch → approval → finance maker-checker payout → reconciliation. | Hospital (12), Manager (06), Maker/Checker (07/08) | `/portal/hospital`, `/portal/claims` | Authority matrix, no payout without approval |
| 4 | 9–11 | **Karim's car accident.** FNOL with photos, surveyor assigned, garage estimate, tariff outlier flagged, adjusted approval, garage paid. | Karim (20), Garage (13), Surveyor (14) | `/claims` | Motor loop |
| 5 | 11–12 | **Fraud catch.** The same bill appears on two claims; a HIGH signal blocks approval until an override note is recorded. | Claims manager (06) | `/portal/claims` | Explainable signal, human override |
| 6 | 12–13 | **Life death claim.** Contestability check, two-level approval, payout split by nominee share. | Karim (20), Manager (06) | `/claims` | Split payout |
| 7 | 13–14 | **Complaint loop.** Rejected claim → complaint → SLA breach (advance the clock) escalates. | Rahima (19), Compliance (10) | `/portal/complaints`, Demo Director | SLA automation |
| 8 | 14–16 | **Regulation as configuration.** Bank RM sells term life and commission accrues; an individual non-life agent is blocked by rule. Free-look cancel claws back. | Bank RM (16), Agent (15) | `/portal/distribution` | Rule, not code |
| 9 | 16–18 | **Insurer B on its own legacy core.** Same purchase and claim; open Core sync: shadow policy mapped to a legacy number; stop the legacy core and watch retries; reconcile. Then the **embedded wallet app** sells a policy through the partner API. | Beta admin (11), Beta life agent (26) | `/portal/legacy`, `/partner-demo` | Two operating models, embedded API |
| 10 | 18–20 | **CEO dashboard and regulatory export.** Settlement ratio, TAT, complaints, lapse risk; export CSV; regulator portal. Close with the claims-ratio message. | CEO (09), Regulator (21) | `/portal/dashboard`, `/portal/regulator` | Compliance by default |

**Core release 2 extras.** Pick any of these if time allows:
- **Ask before buying:** Karim (20), `/shop`, "Would I be paid?" and "Read the full policy" under a quote.
- **A living policy:** buy with monthly payment, then `/policies`, "Change my cover". Advance the clock 35 days and open `/portal/billing` as Finance maker (07).
- **A claim without a form:** Hospital (12) presses "Tell the insurer: patient admitted". Karim taps "Yes, that is me" on `/claims` and adds a signed photo.
- **AI checks a bill, people decide:** Claims officer (05), `/portal/claims`, "Compare with agreed prices".
- **Who may approve how much:** Claims manager (06) proposes, CEO (09) approves on `/portal/authority`.

**Core release 3 extras.** The books must hold sales first. `node e2e/core3.cjs` with `KEEP_CLOCK=1` fills them and leaves the clock where a month is closed.
- **Morning coffee:** CEO (09), `/portal/dashboard`, "Last night": only what needs a person.
- **A payment nobody recognises:** Finance maker (07), `/portal/bank`, "Make a sample", upload, "Ask the AI worker to read them".
- **Two people close a month:** Finance maker (07) prepares, Finance checker (08) closes on `/portal/close`. Then press a figure on `/portal/accounts`.
- **From the books to the regulator:** Compliance (10) signs, CEO (09) files on `/portal/returns`, Regulator (21) reads it.
- **What would a new price have done?** Product manager (03), `/portal/replay`. Then CEO (09), `/portal/stress`, "A very bad flood year". Say that the country is invented.

**Core release 4 extras.** `node e2e/core4.cjs` walks the whole story after a reset.
- **A village is covered:** HR (18), `/portal/families`, upload a family list. Finance maker (07) opens `/portal/payouts` after an event.
- **Buy and ask by phone:** `/phone-demo`, call from Rahima's number, in Bangla. Say that it is typed, not spoken.
- **The river rises:** there is no screen for this, because nobody may type a measurement. Send two pretend forecasts a day apart (command below) and watch sales close on `/portal/climate`. Officer (05) confirms, Claims manager (06) releases.

  ```bash
  curl -X POST http://localhost:4000/v1/demo/hazard -H 'content-type: application/json' -d '{"station":"RIVER_SONALI","metric":"LEVEL","kind":"FORECAST","value":800}'
  ```
- **A wallet fails:** a number ending 903 is refused by the stand-in company. Add another wallet and press "Try again".
- **Missed by the line:** ask the help fund; Claims manager (06) decides, Finance checker (08) releases.
- **For everyone:** `/events` on a phone, in Bangla.

**Fallbacks.** If a payment page stalls: `POST /v1/demo/payments/{ref}/complete`. If the legacy core is down on purpose: Sync now, then Retry failed. Reset takes under a second.

**Verification.** `scripts/demo-verify.sh 5` resets the world and runs every UI journey (phases 1–7 and core releases 1 to 4) five times in a row. `pnpm test` runs all tests (cross-tenant, authority and partner-scope suites included). `node scripts/loadtest.cjs` checks latency budgets.
