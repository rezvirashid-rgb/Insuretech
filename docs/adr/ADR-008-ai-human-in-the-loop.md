# ADR-008: AI human-in-the-loop policy

Status: Accepted (POC)

## Context
The insurer must retain adjudication and financial approval authority; AI output can be wrong.

## Decision
AI produces recommendations with confidence and explanation. Rules decide facts. Named insurer roles decide claims. Every AI call is logged (AiDecisionLog). A deterministic mock provider is always available.

## Consequences
Demonstrates regulatory-safe automation. Straight-through processing is allowed only under an insurer-approved policy version.
