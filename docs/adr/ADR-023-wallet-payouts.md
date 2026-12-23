# ADR-023: Paying people through mobile wallets

Status: Accepted (core release 4). Idea 6 needs it: thousands of small payments in one day.

## One way out
1. Claims, refunds and later event payments create a **payout** in the same transaction in which two people released them. One service sends all of them.
2. The books show cash leaving only when the wallet company or the bank **confirms** it. Until then the claim or refund says "on its way".
3. A payout is Ready, Sent, Paid, Failed or Unclear.

## Never twice
- The order is stored before it is sent. If our server stops in between, the next one asks the wallet company; it does not send.
- No answer means **Unclear**. We ask again after 1, 5, 30, 120 and 720 minutes. Only "we never received it" or "refused" makes a new attempt possible.
- The database allows one open or paid attempt per payout. A paid payout can never change, and its amount can never be edited.

## To the right person
- Only the customer can choose a wallet, with a code sent to that very number. The old number gets a message.
- Until they choose one, the number they sign in with is used.
- A wallet with another name, or one chosen less than three days before a payment, waits for the finance checker, who writes down how they checked it. Staff can never type in a wallet.

## Limits
Largest payment, one wallet per day and all wallets per day are a dated rule with two signatures. Larger amounts and payments to organisations go by bank transfer. A full day continues the next day by itself.

## Honest limits
- The wallet company is a stand-in. Its answers depend on the last digits of the number, so every problem can be shown.
- We do not yet store a customer's bank account, so finance must enter it at the bank for large amounts.
- The limits are placeholders. Our sources disagree on the real ones; the wallet contracts and Bangladesh Bank decide.
