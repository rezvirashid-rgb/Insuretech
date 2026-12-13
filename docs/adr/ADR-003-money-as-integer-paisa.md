# ADR-003: Money as integer paisa

Status: Accepted (POC)

## Context
Floating point errors are unacceptable in premiums, claims and ledgers.

## Decision
Store all amounts as integer paisa with currency BDT. Use a shared Money utility; rounding rules are configured per product.

## Consequences
No float arithmetic on money anywhere. Display formatting handles BN/EN numerals.
