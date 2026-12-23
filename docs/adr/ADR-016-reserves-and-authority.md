# ADR-016: Case reserves and approval limits as a setting

Status: Accepted (core release 2). Replaces the fixed limits in code from phase 4.

## Reserves
1. **Every open claim has money set aside,** changed only by adding a line to its history.
2. **First reserve by rule:** the payable amount for health, the sum assured for a death claim, Tk 50,000 for motor until the damage is assessed.
3. It follows the assessment, becomes zero when the claim is approved, rejected or withdrawn, and moves the ledger each time.
4. A claims manager may change it with a reason. This never changes what is paid.

## Approval limits
1. **Limits are data with versions,** one set for claims and one for hospital stays approved in advance. Each band names who signs.
2. **Two people change them.** A claims manager or administrator proposes, an executive decides. Nobody decides their own proposal, and the database refuses it too.
3. **The top band always needs two people.** A death claim always needs a claims manager and an executive.
4. **A claim keeps the levels it was given when it was filed,** so a new limit cannot speed up a claim that is already waiting.
5. The remaining yearly limit is checked again at final approval, with the policy locked. Two claims cannot pass it together.

## Honest limits
- The first reserves are simple rules, not actuarial estimates. There is no reserve yet for losses that happened but were not reported (R3).
- Limits depend on the amount only, not on the line of business.
