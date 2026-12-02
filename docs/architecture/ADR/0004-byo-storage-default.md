# ADR-0004 — Bring-Your-Own-Bucket by Default; Managed Storage as an Option

**Status:** Accepted
**Date:** 2026-12-02

## Context

Bundles can live in Permahub-managed storage or in a customer-controlled S3-compatible bucket (R2/S3). Recovery must survive Permahub itself.

## Problem

Where do bundles live by default?

## Options

1. **Managed storage only** (simpler onboarding, higher lock-in).
2. **BYO bucket only** (maximum portability, higher friction).
3. **BYO default + managed option** (choice).
4. No storage — customer manages everything outside the product.

## Decision

Option 3: BYO is the default and the recommended production configuration; managed storage is available for teams that want zero setup, with export always available.

## Rationale

- Portability is the core promise; a product that stores the only copy contradicts it.
- BYO removes storage COGS and egress risk.
- Some customers will not configure a bucket; managed storage keeps them.
- Export must work regardless, so lock-in is bounded.

## Trade-offs

- Setup friction (credentials, bucket policy, public-access block).
- Support burden for misconfigurations.
- Two code paths and two failure modes.

## Consequences

- `storage doctor` command and setup validator are P0.
- Managed storage is priced as pass-through + convenience margin.
- Documentation must explain that BYO is the durable option.
- Export is P0 and tested monthly.

## Reversal conditions

Move to managed-by-default if E6 shows BYO completion <30% and support cost per BYO setup exceeds $25, **and** a credible export/portability story keeps the promise intact.
