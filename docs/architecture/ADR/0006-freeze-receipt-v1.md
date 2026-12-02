# ADR-0006 — Freeze Receipt v1: Ed25519 over JCS, Offline Verification

**Status:** Accepted
**Date:** 2026-12-02

## Context

The receipt is the product's trust artifact. It must be verifiable by a third party years later, without Permahub.

## Problem

What format and signature scheme should receipts use, and how stable must they be?

## Options

1. JWT/JWS with a key server.
2. **Plain JSON + JCS canonicalization + Ed25519, frozen schema.**
3. Sigstore bundle (Fulcio/Rekor) only.
4. in-toto statement only.

## Decision

Option 2, with optional in-toto/SLSA export as an additional attachment (not a replacement). Receipt v1 is frozen; any breaking change creates v2 and v1 verification remains supported forever.

## Rationale

- Offline verification requires no key server, no network, no transparency log dependency.
- JCS + Ed25519 is simple, well-specified, and already implemented and tested in this repository.
- JWT adds base64/header complexity without benefit for a document that is stored, not transmitted as a token.
- Sigstore/in-toto are valuable for ecosystem compatibility but introduce external dependencies and keyless trust assumptions that a small vendor cannot guarantee long-term.

## Trade-offs

- No built-in transparency log (added in V2 as an option).
- Key distribution is a UX problem (public key must be discoverable/pinnable).
- Inventing a format risks non-adoption; mitigated by publishing the schema and aligning fields with in-toto semantics.

## Consequences

- Test vector in `SCHEMA-REGISTRY.md` is normative.
- The verifier is open source and ships independently of the service.
- Receipts include `limitations` to prevent overclaiming.
- A public key history endpoint and signed key rotation statements are required before GA.

## Reversal conditions

Adopt Sigstore-wrapped receipts as the default if customers/auditors require it and a stable long-term trust root exists; keep v1 verification regardless.
