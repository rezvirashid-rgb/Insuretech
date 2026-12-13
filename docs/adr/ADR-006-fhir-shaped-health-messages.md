# ADR-006: FHIR-shaped health messages

Status: Accepted (POC)

## Context
National health-claim exchanges (e.g. India's NHCX) use FHIR; hospital onboarding is the bottleneck.

## Decision
Partner health APIs accept FHIR-aligned JSON (CoverageEligibilityRequest/Response, Claim, ClaimResponse, Communication). A zero-integration web portal is offered first.

## Consequences
Cheap future interoperability with national rails. Slight modelling overhead now.
