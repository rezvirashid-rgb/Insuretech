# ADR-020: Reinsurance as it happens

Status: Accepted (core release 3).

1. A treaty is a dated setting: a percentage for each line, the commission and the reinsurers with their shares. A new one starts in the future and needs an executive.
2. A policy keeps the treaty of its first day, for all its later premium and claims.
3. Every premium and claim entry gets the reinsurers' part as its own ledger entry. It is worked out on the running total, so rounding never piles up and a cancelled policy comes back to exactly zero.
4. Booking the parts again adds nothing. A month cannot close while a part is missing.
5. After a quarter is closed, each reinsurer gets a statement: premium, less commission, less their part of the claims we paid. One person prepares, another settles.
6. An AI worker may draft the letter. Our code fills in every figure.

## Honest limits
- Only one kind of treaty: a fixed share of everything. It makes a bad year milder but does not cap it. Cover above a limit comes with the climate line (release 4).
- The treaty, the reinsurers and the percentages are invented. A reinsurance broker must replace them.
- Settling books a payment. No real money moves and nothing is sent to a reinsurer.
