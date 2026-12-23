# ADR-025: From a crossed line to money in a wallet

Status: Accepted (core release 4).

## Code opens the event
A line that is crossed (ADR-024) opens an event for that area, with the readings it rests on. A later line crossed means the earlier parts are owed too. Crossings close together in time belong to the same event: a flood season, or a quake with its aftershocks.

## Who may release money
- **A flood:** one person confirms the readings, a second releases. The second needs authority for the whole sum of every family covered. One signature pair covers all parts, so the rest follows by itself when the river really crosses.
- **An earthquake:** the first part is paid at once under a plan two people signed in advance, with a cap for 72 hours and an end date. If everything due does not fit under the cap, the plan pays nobody and people decide. The rest needs the two signatures.
- **One press stops** automatic payment. It stays off until two people sign a new plan.
- **The database enforces it.** It refuses a payment for an unsigned event, or outside a valid plan.
- No AI takes any part.

## Paying
Every family gets an ordinary claim, approved by rule, and an ordinary payment through the wallet service (ADR-023). Ledger, reinsurance, returns and bank matching work unchanged. One payment per cover and part, enforced by a unique key, so a crash or a second run pays nobody twice. A correction that arrives before signing stops the signature; one that arrives after payment takes nothing back.

## The families cover misses
- **Help fund.** A covered family that was hit and not paid can ask, or its organisation can. One person decides inside a yearly budget, another releases. It is a cost, not a claim.
- **Claims that find you.** Health and motor customers in a flooded area are asked once. Yes opens a claim that waits for bills or photos. No answer means no claim.
- **A public page** shows each event's reading, line, families paid and total, with no personal data.

## Honest limits
- Between a crossed line and the signatures, what we will owe is shown on the event but not booked as a reserve. A month closed in that gap would miss it; the night run flags waiting events.
- A customer's river area is only what they told us.
- Organisation families cannot sign in; their organisation asks for them.
- The plan, the cap and the help budget are invented values.
