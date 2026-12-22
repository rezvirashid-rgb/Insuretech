# ADR-014: How AI agents run, and what stops them

Status: Accepted (core release 1). Extends ADR-007 (ports) and ADR-008 (human in the loop).

## Decision
1. **The model fills in a form.** `AiPort` takes text and returns one typed object. The model gets no tools, no credentials and no database access. Our code chooses the next step.
2. **Two doors.** `think()` checks status, licence and today's budget before each model call. `act()` reads the card again and checks tool, level and amount before each tool call. Refusals are stored.
3. **Levels.** 0 watches, 1 drafts, 2 acts after a person approves, 3 acts alone within its limit. A higher level needs 90% on the test set, scored by the model in use, and an executive's signature with an end date.
4. **Never-list.** The registry refuses to hold tools that approve, reject, cancel, pay, post to the ledger or change limits. The database blocks the same decisions (ADR-013).
5. **Documents are data.** Every charge must be printed in the bill, with that amount on that line. Lines that give orders are dropped and reported. Sums are done by code.
6. **The explainer cannot promise.** The model only maps a question to a clause. The rules engine that pays claims calculates the answer, and a template words it. Unclear questions go to a person.
7. **Mock by default.** `AI_PROVIDER=claude` is a deliberate choice: a key alone changes nothing. It also needs a model name and real prices. Outside demo mode it needs a reference to the written data clearance.
8. **Privacy.** Phone, NID and account numbers are masked before the model sees the text. Runs keep a hash of the input, not the text. The audit log drops bill text and questions.

## Honest limits
- **R1 agents follow fixed steps.** The loop in which a model picks its own next tool comes in R2 and will pass through the same two doors.
- **The Claude adapter has been tested only against a stand-in**, never against the live API. The 40-case score so far belongs to the mock and says nothing about a real model. A mock score cannot raise a level on the paid model. The paid run prints its score but does not save it yet, so no agent can be promoted on the paid model until that is added.
- Masking covers numbers, not names. Drafts keep the diagnosis and item names, which is health data.
- Spotting orders in a document uses a word list and will miss clever wording. Safety does not depend on it: it rests on the printed-amount check, the limits, the person who confirms and the missing money tools.
- The daily budget is checked before a call, so parallel calls can go slightly over.
- The bill reader takes text. Reading photos comes later.
