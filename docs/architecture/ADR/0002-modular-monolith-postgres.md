# ADR-0002 — Modular Monolith with PostgreSQL

**Status:** Accepted
**Date:** 2026-12-02

## Context

The control plane must manage workspaces, projects, snapshots, runs, receipts, tokens, entitlements and audit events for a small team's first ~10k workspaces.

## Problem

Which application and data architecture minimizes operational burden while preserving clear boundaries?

## Options

1. Microservices + message broker + separate databases.
2. Serverless functions + D1/DynamoDB.
3. **Modular monolith + PostgreSQL.**
4. Static-only CLI with no server (receipts stored by the customer).

## Decision

Option 3: one deployable API organized into modules (Identity, Tenancy, Project, Snapshot, Verification, Evidence, Audit), one PostgreSQL database, object storage for bundles, cron scheduler using advisory locks.

## Rationale

- Two engineers cannot operate a service mesh, broker and multiple databases.
- Receipts, entitlements and audit need transactional integrity.
- PostgreSQL provides RLS (tenant isolation), PITR, mature tooling, and easy reporting.
- Module boundaries can be enforced in code review and later extracted if needed.

## Trade-offs

- Single deploy unit = shared failure domain.
- Cross-module queries can erode boundaries.
- Vertical scaling limits before sharding.

## Consequences

- No broker; use a `jobs` table + `FOR UPDATE SKIP LOCKED`.
- No cross-module SQL joins in domain code; read models allowed.
- Migration discipline required (expand/contract).

## Reversal conditions

Extract a service if: a module needs independent scaling (e.g. verification orchestration at >10k runs/hour), or a team owns it independently, or a compliance boundary requires separate data stores.
