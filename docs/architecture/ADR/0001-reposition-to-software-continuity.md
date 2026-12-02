# ADR-0001 — Reposition to Software Continuity; Retire Permanent Hosting as Product Scope

**Status:** Accepted
**Date:** 2026-12-02
**Supersedes:** the implicit product strategy of `deef923` (permanent public Git, static hosting, FlashNS)

## Context

The repository implements permanent public Git remotes, static site deployment and FlashNS names on ArDrive Turbo and Cloudflare. The live site markets "permanent Git & static hosting with instant custom TLDs". The mission brief describes a broader distribution/continuity infrastructure with Irys, Aleph, buckets and preservation records that does not exist in this tree.

## Problem

Does the existing direction have a viable customer and business model?

## Options

1. **Double down on permanent hosting.** Improve limits, add paid storage, market to web3/hobbyists.
2. **Build the brief's distribution infrastructure.** Multi-provider artifacts, Irys + Aleph, preservation records.
3. **Reposition to verified software continuity.** Snapshot buildable state, verify restore, issue receipts; small teams and agencies.

## Decision

Option 3. Retire permanent hosting, FlashNS and DNS resolver from product scope. Preserve the signed-envelope protocol, content-addressed chunking, Git object verification and integrity serving as reusable primitives.

## Rationale

- Permanent hosting has no budget: GitHub Pages (1 GB, 100 GB/mo soft bandwidth) and Cloudflare Pages are free and less constrained than Permahub's 95 KB/asset and ~10 MiB lifetime free upload allowance.
- Public-by-default and no deletion exclude commercial workloads and create legal exposure.
- "Continuity/recovery" has an existing budget adjacency ($6–11B backup/DR software) and no incumbent serving project-level verified restore for small teams.
- The brief's architecture multiplies providers and complexity without evidence of demand; the repository cannot support it.

## Trade-offs

- Abandons existing users attracted by "permanent".
- Requires category education ("continuity").
- Throws away FlashNS/DNS work (sunk cost).
- New product has no moat at MVP.

## Consequences

- New PRD, domain model, schemas and roadmap.
- v1 features remain as a demo and are not maintained as product.
- Marketing language must drop "permanent", "immutable", "decentralized", "sovereign".

## Reversal conditions

Reverse if: (a) ≥40% of 20 interviews report permanent public hosting as a paid need, and (b) at least 5 customers prepay for >10 MiB hosting, and (c) a legal review accepts permanent public storage of customer content.
