# ADR-015: Instalments, mid-term changes and refunds

Status: Accepted (core release 2). Builds on ADR-011 (versions) and ADR-012 (ledger).

## Decision
1. **One table for what is owed.** An `obligation` is an instalment, the extra price of a change, or a refund. Every payment settles exactly one. A second payment, or one that arrives after lapse, is returned.
2. **Instalments are equal parts** of the yearly price at no extra charge, and only where the product allows them. The leftover paisa is spread by the kernel, so the parts always add up. The oldest instalment is paid first.
3. **A missed payment starts the grace days** of the product (30 today). Cover continues. After them a daily job ends the policy. There is no revival: the customer buys again.
4. **A change is priced for the days left.**
   - More cover: the difference is paid at once and the change starts on payment. The offer stays open for 7 days.
   - Less cover: later instalments go down first and the rest is refunded. It is refused after a claim in the same year, and in the free-look days, when cancelling is better for the customer.
5. **A higher limit has its own waiting period.** Until it ends, the old limit applies.
6. **A claim is judged on the version in force on the day of loss.**
7. **A refund needs two finance people,** one to prepare and one to release. The database refuses the same person twice.
8. **Group limits are per employee.** In R1 a whole group shared one limit, which was a bug. An employee who claimed and then leaves stays in the price until the year ends.

## In the ledger
- Paid in full: one entry, as in R1. In instalments: the year is billed to a receivable, and each payment reduces it.
- An upgrade is booked when it is paid. A lapse writes off what was billed and never paid.
- Three new control checks compare the ledger with open instalments, refunds and claim reserves.

## Honest limits
- No automatic collection. The daily job is started by a person or an outside timer.
- If only a date of loss is known and cover changed on that same day, the earlier version is used.
- A renewed policy restarts its waiting period. That is a known gap, unfair to loyal customers, and must be fixed before real use.
- A group renews on its current members. The tax rule for instalments still needs an accountant.
