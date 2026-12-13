# ADR-009: Funds-flow principle

Status: Accepted (POC)

## Context
Platform must not hold or assume customer or claim funds without legal authorisation.

## Decision
The insurer is the merchant of record for premiums and the source of claim disbursements. Premium collection and claim disbursement are separate rails with separate configured accounts. Rokkhok only instructs and reconciles.

## Consequences
Cleaner regulatory position. Reconciliation across provider, bank and insurer is a first-class feature.
