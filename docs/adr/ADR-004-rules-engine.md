# ADR-004: In-house rules and safe expression engine

Status: Accepted (POC)

## Context
Pricing, eligibility, underwriting, claim triage and approval limits must be configurable, auditable and explainable.

## Decision
Build packages/rules: decision tables plus a JSONLogic-style safe expression evaluator that returns a trace. No eval, no arbitrary code.

## Consequences
Every decision is explainable and testable. Heavier engines can be adopted later behind the same interface.
