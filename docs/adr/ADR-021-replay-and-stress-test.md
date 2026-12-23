# ADR-021: Test a price on the past, and stress the company on an invented country

Status: Accepted (core release 3). Ideas 2 and 15.

Two tools that look alike and must never be mixed up.

| | Test a price (replay) | Stress test |
|---|---|---|
| Data | Our own past quotes, customers and claims | An invented country |
| Question | What would these rules have done? | How does the company react to a bad year? |
| Used for | **Required** before publishing a product | Never for a price |

## Test a price
1. A version can be published only with a replay of **exactly these rules** against **exactly what customers can buy today**. Change one word of the rules and the replay is out of date.
2. The report shows money before and after, who would be newly declined, and which group is hit hardest.
3. It says how many past claims today's rules reproduce exactly, so people know how far to trust it.
4. It does not guess who would have left. With no past customers it says that it proves nothing.
5. It only reads. Nothing about a customer changes.

## Stress test
1. Invented families buy our real products and claim under our real rules and treaty.
2. The same start number gives the same result. An ordinary and a stressed year share the same luck, so the difference is the disaster and nothing else.
3. It runs beside the API in its own thread. Only totals are kept.
4. Every page says "Invented data, not for pricing", and publishing refuses a simulation in place of a replay.

## Honest limits
- The chances in the invented country are round guesses, set so that an ordinary year looks ordinary. They come from no survey and say nothing about real places.
- A replay of a small book moves a lot because of one customer.
- Life products are left out of the stress test.
