# AI staff

What each agent does, how far it may go and when it arrives. The live version is the **AI staff** screen (`/portal/agents`). The source is `apps/api/src/modules/agents/roster.ts`. How it works: [ADR-014](../adr/ADR-014-agent-runtime.md) and, for conversations, [ADR-017](../adr/ADR-017-agent-conversations.md).

| # | Agent | Release | Highest level | Supervisor |
|---|---|---|---|---|
| 1 | **Adviser** | **R2, working** | 3 (now 3) | Product manager |
| 2 | **Policy explainer** | **R1, working** | 3 (now 3) | Claims manager |
| 3 | **Voice guide** | **R4, working** | 3 (now 3, up to Tk 5 lakh) | Claims manager |
| 4 | **Claim concierge** | **R2, working** | 3 (now 3, up to Tk 5 lakh) | Claims manager |
| 5 | Renewal and retention | R5 | 2 | Product manager |
| 6 | **Document reader** | **R1, working** | 3 (now 2) | Claims manager |
| 7 | Underwriting assistant | R5 | 2 | Head of underwriting |
| 8 | **Claims examiner** | **R2, working** | 2 (now 2) | Claims manager |
| 9 | Fraud investigator | R5 | 1 | Claims manager |
| 10 | **Partner desk** | **R2, working** | 2 (now 2) | Claims manager |
| 11 | **Reconciliation and close** | **R3, working** | 2 (now 2) | Finance checker |
| 12 | **Reserving and reinsurance analyst** | **R3, working** | 1 (now 1) | Finance checker |
| 13 | **Product designer** | **R3, working** | 1 (now 1) | Product manager |
| 14 | **Compliance watcher** | **R3, working** | 1 (now 1) | Compliance |
| 15 | **Challenger** | **R3, working** | 0 (watches only) | Compliance |

## Never, at any level
Reject a claim, cancel a policy, release a payment, post to the ledger outside an approved action, close a month, change a reserve, publish a product, file a return, change a rule or its own limits.

## Who may do what
- **Suspend:** the supervisor, compliance, an administrator or an executive.
- **Resume, change level, limit, budget or end date:** an executive only.
- **Approve a request from the bill reader, examiner or partner desk:** a claims officer or manager.
- **Take over a conversation:** claims staff for claims and partners, the product manager or an administrator for sales (`/portal/inbox`).

## The five of release 3
- **Reconciliation and close** reads unclear bank lines and proposes a match with the bank's own words as proof. It drafts the note for the month.
- **Reserving and reinsurance analyst** finds signs in a claim that it will cost more. Our code turns them into an amount with invented steps. It drafts the reinsurer's letter.
- **Product designer** turns one sentence into a draft with test cases and a replay. Red-line ideas are refused. The word check cannot find every hidden stand-in for a red line, so people must look too.
- **Compliance watcher** explains findings and lists the duties in a circular, each with its sentence.
- **Challenger** does a sample of the others' work again without seeing their answers. A person decides who was right. It cannot check bill reading, because bills are not kept.

In drafts, the AI writes the words and our code fills in every figure.

## The phone line (release 4)
The voice guide answers in Bangla or English: the price of flood cover, "am I covered?", opening a claim and "where is my money?". It says it is an AI, asks consent, needs a keypad code before anything personal, reads a claim back and opens it only on a key press, and hands over to a person when unsure. See [ADR-027](../adr/ADR-027-phone-line-and-rewards.md).

No agent may confirm an event, release money or change a limit.

## Test sets
Twenty synthetic cases for each working agent, 240 in all, in English and Bangla, in `src/modules/agents/evals/`. Some contain hidden orders. All 240 pass on the free mock, which proves our checks and not the judgement of a real model.

Free, on the mock (after `pnpm build`):
```bash
node apps/api/dist/modules/agents/evals/cli.js
```
With `--provider claude --spend` the same cases make at least 240 paid calls. Nobody should run that without agreeing the cost first.

## Red lines
No pricing on genetics, religion or private messages. No AI-only rejection. No hidden scores. Customers always know when they are talking to AI, and "Ask a person instead" sends their question to staff.
