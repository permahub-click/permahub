# ADR-0005 — Object Lists Live in `bundle.json`; Database Stores Only Summary

**Status:** Proposed (decide before private beta)
**Date:** 2026-12-02

## Context

A snapshot may contain 20,000+ objects. The data model currently has a `bundle_objects` table for referential queries and GC.

## Problem

Should object-level metadata be duplicated in PostgreSQL?

## Options

1. **Keep `bundle_objects` rows** (queryable, simple GC).
2. **Store only counts/digests in DB; object list in `bundle.json`** (smaller DB, bundle is source of truth).
3. Hybrid: store a Bloom filter/summary + rely on bundle for detail.

## Decision

Option 2 at scale; Option 1 is acceptable for MVP (<50M rows). Implement the interface so the storage of object lists is behind a repository, and set a migration trigger.

## Rationale

- The bundle already contains the authoritative list (signed by digest); duplicating it risks divergence.
- 10k projects × 20k objects = 200M rows, which is expensive for a small team.
- GC can use a compact index of referenced object keys derived from bundle digests.

## Trade-offs

- Some queries require reading `bundle.json` from storage.
- GC needs a separate index.

## Consequences

- `Snapshot` aggregate exposes `objectCount` and `bundleDigest`, not the list.
- A `bundle_index` table (snapshot_id, object_key_hash) may be added if GC needs it.
- Migration path documented in DATA-MODEL §7.

## Reversal conditions

Keep rows if object-level queries become a product feature (e.g. "which snapshots contain this file") or if DB size stays <50 GB at 10k projects.
