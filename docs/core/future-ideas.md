# The 18 future ideas

Each idea has a **sandbox version** (built on synthetic data, fully in our control) and a **gate** (what must open outside before a real customer uses it). Order and status: [`core-plan.md`](core-plan.md).

**About the sources.** They come from search summaries of secondary sources in December 2026. The original articles could not be opened from the build environment. Check them before quoting them to anyone. "Our idea" means we found no outside evidence, for or against.

## Built, or partly built, in R1 to R4

| # | Idea | What works now | Gate for real use | Evidence |
|---|---|---|---|---|
| 1 | **Glass insurer.** Daily seals over the books that anyone can check | Automatic daily seals, public check page, offline script, changed row detected in tests | Go-live gate only. Needs an outsider who saves hashes | Regulator order against insurers' "double servers", 2026: [BSS](https://www.bssnews.net/business/418886) |
| 10 | **AI staff with a licence card.** Level, limit, supervisor, record, off switch | 15 cards, 12 working agents, approvals, budgets, suspend | Go-live gate only | [BCG on an agentic core](https://www.bcg.com/publications/2026/unified-agentic-core-insurance); EIOPA (Feb 2026) reportedly finds most autonomous agents still at proof of concept |
| 3 | **"Would I be paid?"** The rules engine answers before a purchase or claim | Works on policies already held and **before buying**. The policy wording is generated from the same rules | Go-live gate only | An AI model that turned policy wording into code gave correct claim decisions 44% of the time: [2502.17638](https://arxiv.org/pdf/2502.17638). So our rules come first and the wording is generated from them |
| 5 | **Proof at capture.** Photos signed with time and place in our app | Works in the browser: one-time request, signature, server check, unsigned photos marked. It does not prove the scene is real | Go-live gate only. Stronger proof needs a native app | Insurers report AI-made claim photos: [SAS, May 2026](https://www.sas.com/en_za/news/press-releases/2026/may/synthetic-images-ai-insurance-fraud.html) |
| 7 | **Claims that find you.** We open the claim, the customer confirms | Hospital part: an admission opens the claim and the customer taps "Yes, that is me". In a flooded area, health and motor customers are asked, and one tap opens the claim | Hospital agreements, consent, official flood data | Our idea |
| 2 | **Replay before launch.** Run a new price or rule over all history first | Works on past quotes, customers and claims, and publishing is impossible without it | Go-live gate only | Our idea; normal practice in software testing |
| 15 | **Bangladesh in a box.** Simulated people, floods and illness for stress tests | Works for retail health and motor with four scenarios. Every number about the country is invented | Never the only basis for a price | Our idea |
| 18 | **Self-closing insurer.** The routine runs every night, people see exceptions | Eight night jobs and an exception list. A month still needs two people | Go-live gate only. Real bank feeds | Our idea |
| 4 | **Insurance by phone call.** Buy, ask and claim by speaking Bangla | Bangla text stand-in: price, cover, claim, money and a link to buy | Tested Bangla speech supplier, consent to record | A Daily Star op-ed reportedly puts full digital literacy just above 6%, and 23% with help |
| 6 | **Money before the flood.** Pay when the forecast crosses the line | A forecast over the line opens an event; two people release the first part to wallets | Product approval, reinsurer, official forecast data | Cash about five days before a Jamuna flood peak reportedly improved welfare: [WFP evaluation](https://www.wfp.org/publications/bangladesh-anticipatory-action-impact-evaluation). We found no insurer doing this here |
| 11 | **Prevention dividend.** Rewards for raising goods, check-ups, safe driving | Small wallet rewards with proof and a yearly budget. Switched off until counsel agrees | Legal view on rewards against rebate rules | A US study of home fire sensors reports 0.39 fewer fire claims per 1,000 home-years: [Whisker Labs](https://www.whiskerlabs.com/how-effective-are-loss-prevention-programs-for-insurers/). It comes from the seller |
| 16 | **Dhaka earthquake cash.** Shaking confirmed by sensors, cash in minutes | Two sources must agree; a first part is paid under a plan signed in advance | Product approval, reinsurer, official shaking data | Our idea for Dhaka. One quake could hit every customer at once, so reinsurance comes first |

## Planned

| # | Idea | Release | Sandbox version | Gate for real use | Evidence |
|---|---|---|---|---|---|
| 8 | **Cover that switches on and off.** By trip, shift or season | R5 | Exact cover times (already stored) and mock trips | Product approval, partner trip data | Our idea |
| 9 | **AI assistants as customers.** Machine-readable catalogue and a signed spending limit | R5 | Catalogue server with a sandbox assistant | Legal view on consent given by a machine | Insurance quotes inside ChatGPT: [Insurance Business](https://www.insurancebusinessmag.com/uk/news/technology/openai-greenlights-insurance-quotes-within-chatgpt-564690.aspx). Most reportedly hand over before purchase |
| 14 | **Fraud network without sharing data.** "Was this bill claimed elsewhere?" by encrypted matching | R5 | Between our two demo insurers | Insurer agreements, consent rules | Research papers only; no live network found |
| 12 | **Digital shomiti.** A village, factory or alumni pool with a vote on hardship cases | R6 | One synthetic pool, we carry losses above its limit | Takaful and pool rules | Our idea, based on local savings groups |
| 13 | **Diaspora flood bond.** Bangladeshis abroad fund part of their home district's flood risk | R6 | Simulated bond on synthetic floods | Securities approval | Tokenised reinsurance exists but is tiny: [Oxbridge](https://www.insurancebusinessmag.com/reinsurance/news/breaking-news/oxbridge-re-goes-crosschain-to-unlock-tokenized-reinsurance-demand-568481.aspx) |
| 17 | **Insuring the machines.** Cover for costly mistakes by a business's AI agents | R6 | Price from our own decision and agent records | Reinsurer appetite | [Munich Re](https://www.munichre.com/en/solutions/for-industry-clients/insure-ai.html) and US startups sell early versions |

## Rules for every idea
- It may enter the plan only if it needs no change to the kernel.
- It follows the red lines in [`agents.md`](agents.md).
- It is dropped if its sandbox version does not help a customer or lower a cost we can measure.
