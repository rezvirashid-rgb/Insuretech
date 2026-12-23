# ADR-022: Returns for the regulator, and fixed checks

Status: Accepted (core release 3).

## Returns
1. A quarterly return is made only from closed months. Every line keeps the accounts and dates behind it, so anyone can add it up again from the ledger.
2. Compliance prepares and signs. A different right, held by an executive, files it. A filed return never changes; a correction is a new version.
3. The figures of a draft cannot be edited either. A wrong figure is corrected in the books.
4. The regulator sees filed returns only, each checked against the ledger again at the moment of reading.

## Checks
1. Fixed rules look every night for ended licences, late claims and complaints, open months, missing filings, unpaid reinsurers, broken seals and costs over the limit.
2. An AI worker may explain a finding in plain words. It cannot add one, remove one or play one down.
3. It can also read a circular and list the duties, each with the sentence it comes from. A duty whose sentence is not in the text is thrown away. Sentences that sound like a duty but are not in the list are shown.

## Honest limits
- **The layout is ours.** We did not find the official IDRA form. It must replace this one before real use. The layout is a dated setting, so no code changes.
- The deadlines (15 days to close, 45 to file, 60 to settle, 30 days' warning for a licence) are invented working targets, not the law.
- Filing puts the return on the regulator's screen in this demo. Nothing is sent to IDRA.
