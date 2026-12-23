# ADR-019: Earning premium, closing months and the night run

Status: Accepted (core release 3). Idea 18.

## Earning
1. Premium pays for cover over time. At the end of a month the ledger keeps back the part for cover still to come, worked out day by day for each policy.
2. Earned premium is always "written minus kept back". The two can never drift apart, and no paisa is lost.
3. Months are calendar months in Dhaka. Every line of business, fund and yearly group closes on its own.

## Closing a month
1. Months close in order. A month closes only when it is over, every reinsurer's part is booked and the books agree with the daily work.
2. One person prepares, a **different** person closes. If any figure changed after the preparation, it must be prepared again.
3. The closing entries, the lock, the decision and the seal are written together or not at all.
4. After that the **database** refuses every entry dated in the month, whoever asks. A late item goes into the next open month.
5. Bank lines nobody explained and other known gaps are shown as warnings, with their amounts. They do not block, but the person who closes has seen them.

## Bank and journals
- A bank line is matched by itself only when the reference and the amount are exactly right. Otherwise a person decides. An AI worker may propose, with the words of the bank as proof.
- The amounts of a match must add up exactly. The database checks this. A difference needs a journal.
- Journals are for office costs, bank items and capital, with two signatures. They cannot touch premium, claims, reserves or reinsurance.

## Rules with a date
Percentages and limits are versions with a start date. One person proposes, an executive approves. The past is never calculated again.

## The night run
Seven jobs run after each day in a fixed order: billing, bank, reinsurance, checks, compliance, second opinions, seal. A job that fails is reported and does not stop the others. People see only what needs them. **It never closes a month.**

## Honest limits
- "Claims not yet reported" is an invented percentage until an actuary sets it.
- Life has no reserve, so life results are not meaningful yet (release 6).
- No tax, payroll, investments or full IFRS 17. An open month shows premium that is not spread yet.
