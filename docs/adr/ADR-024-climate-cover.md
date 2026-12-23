# ADR-024: Climate cover that pays on a measurement

Status: Accepted (core release 4).

## What it is
A fixed amount when a river or an earthquake crosses an agreed line. Nobody surveys damage. The line, the measuring point, the stages and the share each stage pays are part of the product, so they are tested, approved and versioned like any other rule.

## Code decides, from records that cannot change
1. One pure function, `checkTrigger`, says whether a line was crossed. No person and no AI has a say in it.
2. Readings are only ever added. A correction is a new revision next to the old value.
3. An answer can be **unclear**: old, missing or doubtful data, one forecast where two are needed, or sources that disagree. Unclear never pays and never counts as "no flood". Silence where families are covered raises an alarm.
4. An earthquake needs at least two independent sources. A flood forecast needs two in a row.

## We only sell what we can pay
- There is a ceiling per area, per flood and per earthquake. It is a dated rule with two signatures.
- Room is checked under a lock when a customer applies and again when they pay. If it is gone, the money goes straight back.
- Flood cover is sold for a season, earthquake cover for a year. Both start after a waiting period.
- Sales close for an area when its measurement nears the line, or when there is no fresh measurement.

## Honest with the buyer
Before paying, the buyer sees the line, how often it was crossed, and the warning: you can have damage and get nothing. They tick that they understood. No claim, hospital bill or repair can be filed against this cover.

## Families and organisations
A family buys for itself. An organisation uploads up to 5,000 families for one area; the money goes to each family's own wallet, never through the organisation. A wallet appears once on a list.

## Honest limits
- Places, stations, lines, histories and prices are invented. An official data source and an actuary replace them.
- The measurements come from a stand-in. Its readings arrive every six hours.
- Agents, brokers, banks and partners cannot sell this cover yet.
- A family that bought its own cover and is also on a list holds two covers.
- We cannot check that the families on a list agreed; the organisation declares it.
- There are no dedicated rules for this kind of cover in Bangladesh as far as we found. Counsel and IDRA must approve before real use.
