# ADR-013: One decision record for people, rules and AI, with evidence

Status: Accepted (core release 1). Extends ADR-008.

## Decision
- `decision` stores who or what decided, under which authority and limit, for how much and why. `evidence` stores each bill, photo, survey, estimate or document with its source, hash, time and place.
- A claim approval lists the evidence held at that moment.
- The database enforces the lines that matter most:
  - claims approved or paid in the ledger need a decision id;
  - an approval, a rejection and a payment release can only be made by a **person**;
  - an agent can only be the actor of an `AGENT_ACTION`;
  - an amount above the recorded limit is refused.
- When a person approves an agent's request, the person is the decision-maker and the agent is recorded as its source.

## Consequences
- "Why was this paid?" is one lookup, shown on the ledger screen.
- For an approval with several levels, the limit is recorded only on the level that has one. The matrix itself stays in `claims/rules.ts` until authority limits become settings in R2.
- Evidence stores hashes and descriptions. The POC has no file storage, so originals are not kept.
