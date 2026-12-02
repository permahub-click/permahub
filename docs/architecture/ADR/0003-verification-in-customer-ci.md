# ADR-0003 — Execute Verification in Customer CI

**Status:** Accepted
**Date:** 2026-12-02

## Context

Verification means restoring a snapshot in a clean environment, building it and running smoke checks. This requires compute, a container runtime, network access and time.

## Problem

Where should verification execute?

## Options

1. **Customer CI (GitHub Actions first).**
2. Permahub-hosted runner fleet (containers/VMs).
3. Customer machine only (local).
4. Hybrid: local for dev, hosted for scheduled.

## Decision

Option 1 for MVP; local execution supported for development and offline restore; hosted runners deferred until demand and unit economics are proven.

## Rationale

- Zero capex and near-zero COGS; margin does not depend on compute utilization.
- The customer's CI is the environment they actually deploy from, making the verification more credible.
- Avoids building and securing a multi-tenant code execution platform (one of the highest-risk things a small team can build).
- Aligns with the "run where the code already runs" principle.

## Trade-offs

- Onboarding requires CI setup (friction).
- CI variance can cause flaky results; environment fingerprinting and pinned images are required.
- Customers without CI cannot use scheduled verification initially.

## Consequences

- GitHub Action is a P0 deliverable and primary distribution channel.
- Receipts must record environment fingerprint and external run reference.
- A "local verify" path is required for air-gapped/offline use.
- Managed runner is an explicit future option, priced separately.

## Reversal conditions

Add hosted runners if: >30% of trials fail at "no CI available", or agencies require white-label verification without touching client CI, and the price supports ≥70% gross margin at that volume.
