# ADR-005: Transactional outbox and BullMQ

Status: Accepted (POC)

## Context
Payment confirmation, policy issuance and claim approval must reliably trigger downstream work.

## Decision
Write domain events to an outbox table in the same transaction as state changes; a worker publishes to an in-process bus and BullMQ jobs. All writes and callbacks carry idempotency keys.

## Consequences
Reliable at-least-once delivery with idempotent consumers. Interfaces are shaped so Kafka/RabbitMQ can replace the bus later.
