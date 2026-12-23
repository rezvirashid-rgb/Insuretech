# ADR-026: Reinsurance above a limit

Status: Accepted (core release 4).

## What it is
The fixed share (ADR-020) passes on a part of every taka. It does not stop one flood from being too large. A second treaty, a dated setting signed by two people, pays per event what is left with us above a limit, up to its own maximum. It applies to floods and earthquakes.

## Booking
- The reinsurer's share of an event is the difference between what it should be now and what was booked before, so later claim changes are followed both ways.
- The price is booked month by month from the month the first climate cover was sold.
- Both sit in the same table as the fixed share. Statements, the balance sheet, month close and the book checks therefore include them without a second path.

## What we may sell
Sales per flood or quake stop at the lower of the board's ceiling and the largest loss that leaves us with no more than the amount we say we accept, after both reinsurances.

## Honest limits
- No reinstatement premium, no hours clause and no yearly aggregate: a second event is covered in full again. A real slip will say otherwise.
- The limit is applied to each event as we group crossings (ADR-025), which a reinsurer may define differently.
- Sold cover is not rechecked when the treaty changes: a smaller new treaty does not reduce promises already made.
- The bad-year table uses an invented share of flooded families who get nothing. All prices and limits are invented until a broker places the cover.
