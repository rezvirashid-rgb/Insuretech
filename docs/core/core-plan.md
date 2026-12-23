# Core insurance platform: plan and status

The working plan for running our own insurance company on this platform, all lines, with a small team. The finished POC plan stays in [`docs/poc-plan.md`](../poc-plan.md).

Legal and market facts here come from secondary sources. See [`licensing-questions.md`](licensing-questions.md) for what must be confirmed.

## In one sentence
A strict core that never gets money or cover wrong, surrounded by AI agents that do the work, with people making the decisions that hurt or cost someone.

## Four layers
| Layer | What | Rule |
|---|---|---|
| 4 Channels | App, WhatsApp, phone, portals, partner API, other people's AI assistants | Same journeys, same rules |
| 3 Agents | 15 AI workers with a job, tools, a limit, a supervisor and an off switch | [`agents.md`](agents.md) |
| 2 Engines | Products, underwriting, claims, climate triggers, fraud, reinsurance, simulation | Tested, versioned, no AI opinion |
| 1 Kernel | Contract, money, obligation, decision, evidence | No AI, enforced by the database |

A line of business (health, motor, life, climate) is a plug-in: risk object, trigger, payout pattern. No line may create its own money or policy tables.

## Releases
Each idea first ships as a sandbox version on synthetic data. It goes live only when its outside gate opens. Ideas are explained in [`future-ideas.md`](future-ideas.md). Each release needs its own go-ahead.

| Release | Core work | Agents | Ideas | Status |
|---|---|---|---|---|
| **R1** | Kernel, ledger, decisions, evidence, agent platform | 2, 6 | 1, 10, first part of 3 | **Built** |
| **R2** | Health in depth: endorsements, instalments, lapse, case reserves, authority limits as settings | 1, 4, 8, 10 | 3, 5, 7 (hospital) | **Built** |
| **R3** | Month close, earned premium, reinsurance, regulator returns | 11, 12, 13, 14, 15 | 2, 15, 18 | **Built** |
| **R4** | Climate line, mobile wallet payouts, Bangla voice | 3 | 4, 6, 7 (flood), 11, 16 | Planned |
| **R5** | Motor in depth, recoveries, open insurance | 5, 7, 9 | 8, 9, 14 | Planned |
| **R6** | Life company, community and capital products | — | 12, 13, 17 | Planned |

## What R1 contains
- `packages/kernel`: balanced entries, splits that lose no paisa, version lookup by two dates.
- Policy versions, ledger with funds, decisions and evidence. ADR [011](../adr/ADR-011-policy-versions.md), [012](../adr/ADR-012-ledger-and-funds.md), [013](../adr/ADR-013-decisions-and-evidence.md).
- Agent platform with a mock and a Claude adapter. ADR [014](../adr/ADR-014-agent-runtime.md).
- Screens: `/portal/ledger`, `/portal/agents`, "Read bill with AI" on the hospital desk, "Would I be covered?" on My policies, and the public `/books/ALPHA`.
- One business change: commission is calculated on net premium.

## What R2 contains
- **A health policy for its whole year:** monthly payment, grace days and lapse, upgrades and downgrades, refunds with two signatures, employees joining and leaving. ADR [015](../adr/ADR-015-obligations-and-changes.md).
- **Claims:** cover as it was on the day of loss, limits per employee, case reserves, approval limits as a setting. ADR [016](../adr/ADR-016-reserves-and-authority.md).
- **Four more agents** that hold a conversation, and a staff inbox where people take over. ADR [017](../adr/ADR-017-agent-conversations.md).
- **Ideas:** ask before you buy, wording made from the rules, signed photos, a hospital admission that opens the claim. ADR [018](../adr/ADR-018-signed-photos-and-wording.md).
- New screens: `/portal/billing`, `/portal/inbox`, `/portal/authority`, `/portal/underwriting` and the policy wording page. Changed: shop, buy, policies, claims, hospital, garage, group and the claims desk.

Not in R2: automatic collection, revival of lapsed policies, photo storage outside the database, real hospital or payment connections.

## What R3 contains
- **Books that close:** premium earned day by day, a month closed by two people and locked by the database, bank matching, journals, profit and balance sheet. ADR [019](../adr/ADR-019-earning-and-closing.md).
- **Reinsurance:** the reinsurers' part of every premium and claim, quarterly statements, settlement. ADR [020](../adr/ADR-020-reinsurance.md).
- **Test a price** on our own past customers before publishing, and a **stress test** in an invented country. ADR [021](../adr/ADR-021-replay-and-stress-test.md).
- **Returns and checks:** signed, filed, traceable to the ledger, visible to the regulator. ADR [022](../adr/ADR-022-returns-and-checks.md).
- **Five more agents** for finance, reserves, products, compliance and second opinions. See [`agents.md`](agents.md).
- New screens: `/portal/close`, `/portal/bank`, `/portal/accounts`, `/portal/reinsurance`, `/portal/returns`, `/portal/replay`, `/portal/stress`, `/portal/night`. Changed: dashboard, products, claims desk, AI staff, regulator. The menu shows the finance, product and control pages only to people who may open them.
- The customer pages are now fully in Bangla. Error messages from the server are still in English, and so are the staff pages.

Not in R3: real bank, reinsurer or IDRA connections, other kinds of treaty, life reserves, full IFRS 17, tax, payroll and investments. **An insurance accountant, an actuary and a reinsurance broker must confirm the rules before real use.**

### How to check it
```bash
pnpm test
```
```bash
scripts/demo-verify.sh 5
```
The second command needs the API and the web app running, with `DEMO_MODE=true`, `DEMO_FIXED_OTP=123456` and `RATE_LIMIT=off`. All test users sign in from one address, so the normal limit of 60 sign-in calls a minute would block them. Use these three settings only on a demo machine.

## Before any real customer
- Replace the wide `withSystem` database access in customer paths with narrow rights.
- Encrypt NID and health data. Move timers to a real queue. Test backup and restore.
- Fix the open dependency warnings and pass an outside penetration test.
- Create version 1 and opening balances for every migrated policy.
- Move photos out of the database, and keep waiting periods across renewals.
- Replace the invented percentages, treaty, deadlines and return layout with confirmed ones (see questions 23 to 26).
- Run in shadow: recompute a partner insurer's past book until every difference is explained.

## Company track, in parallel
| Gate | Meaning |
|---|---|
| G0 Legal | Written opinion on licences, health under non-life, data location and AI |
| G1 Partner book | A licensed insurer runs one product on our core and carries the risk |
| G2 Own non-life | New licence, or control of an existing insurer after deep checks on old liabilities |
| G3 Life | Second company, once non-life closes its books cleanly |

Part-time experts we cannot skip: actuary, insurance accountant, claims lead, reinsurance broker, compliance officer.

## Open decisions
1. New licence, or buy an existing insurer?
2. Which insurer to approach as first partner?
3. Conventional, Takaful or both? The ledger supports both.
4. Where does the capital come from? About Tk 70 crore is the reported minimum for both companies, before running costs.
