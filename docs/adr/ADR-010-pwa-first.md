# ADR-010: PWA first, native later

Status: Accepted (POC)

## Context
A POC needs reach and speed; Bangladesh users are mobile-first on low-end devices.

## Decision
Build a mobile-first Next.js PWA (offline surveyor capture, installable). Decide on Flutter at the MVP based on pilot feedback.

## Consequences
One codebase for the POC. Some native capabilities (background sync, deep camera control) are limited.
