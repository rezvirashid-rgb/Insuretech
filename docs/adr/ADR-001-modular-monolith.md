# ADR-001: Modular monolith

Status: Accepted (POC)

## Context
Insurance transactions need consistency, traceability and reliable financial processing. A POC team is small.

## Decision
One NestJS application with strict module boundaries (enforced by eslint-plugin-boundaries). Modules interact only through service interfaces and domain events.

## Consequences
Fast to build and debug; splitting into services later is possible along existing boundaries. No Kafka, Kubernetes or microservices in the POC.
