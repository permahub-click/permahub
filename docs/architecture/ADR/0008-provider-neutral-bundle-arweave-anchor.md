# ADR-0008 — Provider-Neutral Bundle; Arweave as Optional Anchor Only

**Status:** Accepted
**Date:** 2026-12-02

## Context

Permahub v1 stores everything on Arweave via ArDrive Turbo, with a 95 KB per-asset limit and a ~10 MiB lifetime free upload allowance. The brief proposes Irys and Aleph as distribution/compute providers.

## Problem

Should the product depend on a decentralized storage network?

## Options

1. Arweave/Irys as primary storage.
2. S3-compatible storage as primary; Arweave as optional anchor.
3. Multi-provider abstraction across Arweave/Irys/Filecoin/Aleph from day one.

## Decision

Option 2. Bundles are provider-neutral content-addressed objects in S3-compatible storage. An optional "anchor" writes a Merkle root/timestamp to Arweave (or another transparency service) for independent existence proof.

## Rationale

- Storage is commoditized: R2 $0.015/GB-month vs Arweave ~$44–55/GiB one-off; customers already have buckets.
- Permanent public storage conflicts with private/commercial code and erasure obligations.
- Multi-provider abstraction is premature complexity; the bundle format already provides portability.
- Anchoring captures the legitimate benefit (independent timestamp/integrity) without the constraints.

## Trade-offs

- Loses "permanent" marketing narrative (intentional).
- Anchor adds a small one-off cost and an external dependency (optional).
- Customers who want decentralized storage can point BYO at Filebase/Storacha (S3-compatible).

## Consequences

- `StorageRef` + `Digest` separation is retained from the brief.
- Arweave code in v1 becomes an optional adapter, not the core.
- Cost model no longer depends on AR price.

## Reversal conditions

Adopt a decentralized primary if a customer segment requires it and pays enough to cover 100× storage cost, or if S3-compatible providers become unavailable/uneconomic.
