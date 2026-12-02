# ADR-0009 — Publish the Receipt Schema and an Open Verifier

**Status:** Accepted
**Date:** 2026-12-02

## Context

Customers must show receipts to clients, contractors and auditors. Those parties do not have Permahub accounts and should not have to trust Permahub's servers.

## Problem

Should the receipt format and verifier be proprietary or open?

## Options

1. Proprietary format, verification only through Permahub.
2. **Open schema + open-source verifier; hosted verification optional.**
3. Fully decentralized attestation (on-chain) from day one.

## Decision

Option 2. Publish JSON Schemas, canonicalization rules, test vectors and an Apache-2.0/MIT verifier CLI. The hosted service adds convenience, history and integrations, not exclusive verification.

## Rationale

- Trust in a small vendor is the primary adoption barrier; openness is the cheapest credible answer.
- An open format can become an interchange standard (moat candidate M5), while a proprietary one cannot.
- Auditors and clients can verify with a 10-line script or the CLI.
- It forces internal discipline: no hidden fields, no server-side reinterpretation.

## Trade-offs

- Competitors can implement the format.
- Schema changes become public commitments (hence the freeze policy).
- Support burden for third-party implementations.

## Consequences

- Verifier repo with conformance tests and the published vector.
- Receipt `issuer_key_id` and a signed key-history document.
- No "verification requires an account" dark pattern.
- Brand trust must be earned through correct, conservative verification, not lock-in.

## Reversal conditions

Never close the format. If a security issue requires a change, publish v2 and a migration, and keep v1 verification.
