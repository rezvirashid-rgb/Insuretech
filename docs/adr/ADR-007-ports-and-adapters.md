# ADR-007: Ports and adapters for all external systems

Status: Accepted (POC)

## Context
Payment, SMS, WhatsApp, NID, regulator gateway, AI and legacy cores will change per insurer and over time.

## Decision
Define a port (interface) per external capability with a mock implementation for the POC and a shared contract test suite for real adapters.

## Consequences
POC runs fully offline and deterministic; real integrations drop in during the MVP.
