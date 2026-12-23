# ADR-017: One conversation loop for every agent that talks

Status: Accepted (core release 2). Extends ADR-014 and keeps its two doors, `think()` and `act()`.

## Decision
1. **The model names the next step on a form.** Our code does the step, words the reply from its result, and asks again, at most three times for each message. The model never writes a price, a promise or a decision.
2. **Every step passes both doors.** Suspending an agent stops it in the middle of a conversation, and a person takes over.
3. **A person is always one tap away.** Two messages in a row that the AI does not understand also bring one. Once a person replies, the AI stays silent until staff hand the conversation back.
4. **One conversation belongs to one insurer** and one user. Nothing from another insurer, customer or partner can appear in it.
5. **A claim is opened from a chat only after a yes** to exactly the facts that were shown. If they change, the question is asked again.
6. **Guesses are said aloud.** If the adviser assumes a Silver plan, it says so.
7. **A hospital admission opens the claim** (idea 7). The customer answers "Yes, that is me" or "Not me". For a group member the hospital confirms the person, so HR never learns about the illness. If the agent may not act, the admission waits in the staff inbox.
8. **The claims examiner compares, people cut.** It matches bill lines with agreed prices. It proposes a cut only if the item is clear and the number of days is printed. A person applies the cut and a person sends the letter, in that order.

## Honest limits
- **All scores belong to the free mock.** 120 of 120 test cases pass on it. That proves our checks, not the judgement of a real model. The paid run has never been made.
- The mock understands a limited set of English and Bangla phrases, so a real conversation will feel stiffer than with a real model.
- The hospital message is a screen and an API of our own. No real hospital is connected.
- The house insurer's adviser quotes the whole catalogue. Whether an insurer may do that is a question for counsel.
