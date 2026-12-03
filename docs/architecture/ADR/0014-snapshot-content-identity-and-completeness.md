# ADR-0014 — Snapshot Content Identity and Completeness Contract

**Status:** Proposed
**Date:** 2026-12-03
**Supersedes:** ADR-0005 in part (object-list storage), and the digest definition in `SCHEMA-REGISTRY.md` §2
**Related:** ADR-0010 (receipt v2), ADR-0013 (run model)

## Context

Two independent defects sit in the snapshot definition.

**1. The digest is not deterministic.** `SCHEMA-REGISTRY.md` §2 defines `bundle_digest = sha256(JCS(bundle_document_without_bundle_digest))`, while requiring `bundle.json` to contain `snapshot_id` (a ULID) and `created_at`. Both change on every capture. Therefore:

- two captures of identical content produce different digests;
- `UNIQUE (workspace_id, digest)` (`DATA-MODEL.md` §2.7) never dedupes;
- `STATE-MACHINES.md` §1's "a re-snapshot with identical inputs produces the same digest" is false;
- "idempotent by digest" (`SRS.md` §3.2) is unimplementable.

**2. "Complete buildable state" is untrue.** `git bundle --all` captures committed objects and refs only. Staged, unstaged and untracked files, Git LFS objects, submodule contents, `.gitignore`d-but-required artifacts and `.git` internals are absent, and the system reports success regardless. Because the digest is computed from `bundle.json` alone, an agent's uncommitted work yields an *identical* digest and a cached success (`docs/red-team/04` §2).

ADR-0005 also left object-list storage unresolved: the DB carries `bundle_objects` while the bundle is described as authoritative, with a migration trigger but no decision.

## Problem

What is the immutable identity of a snapshot, and how does a snapshot state — without the possibility of silence — what it did not capture?

## Options

1. **Keep the digest over the full `bundle.json`.** Simple; breaks dedupe, idempotency and content identity.
2. **Compute `content_digest` over the content set only; keep capture metadata outside; include completeness inside the digest.**
3. **Two digests** (content and capture) with both stored and either usable for dedupe.
4. **Digest a sorted object list only**, excluding source and manifest.

## Decision

Option 2.

### `content_digest` definition

```
content_digest = "sha256:" + hex(SHA-256(JCS(C)))

C = {
  bundle_version: 2,
  manifest_sha256: "<64 hex>",
  source: {
    provider: "git" | "tar",
    commit:   "<40 or 64 hex>",        // omitted for tar
    tree:     "<40 or 64 hex>",        // working-tree tree object when captured
    lfs:      [{ oid, size }],         // sorted by oid
    submodules: [{ path, commit }]     // sorted by path
  },
  objects:    [{ path, sha256, size, mode }],   // stored objects; path = storage key; sorted by path
  completeness: {
    status: "complete" | "partial" | "degraded",
    captured: ["committed","staged","unstaged","untracked","lfs","submodules"],
    excluded: [{ class, reason, count, material }],
    scanner:  { ran: true, best_effort: true }
  }
}
```

**Excluded from `C` and stored in a separate `capture` block (not digested):** `snapshot_id` (ULID), `created_at`, `captured_by`, `tool_versions`, `storage_binding_id`.

### Rules

- **R1 — Determinism.** Two captures of the same content with the same completeness produce the same `content_digest`, on any machine, at any time.
- **R2 — Identity.** `content_digest` is the snapshot's identity: `UNIQUE (workspace_id, content_digest)` is the dedupe key. `snapshot_id` is a handle, not an identity. A repeat capture of identical content returns the existing snapshot; the duplicate attempt is recorded as an audit event, not as a new snapshot.
- **R3 — Receipt binding.** Receipts bind `content_digest` (ADR-0010). A receipt never references `snapshot_id` as its subject.
- **R4 — Completeness is derived, never operator-settable.** Status follows mechanically from `excluded[]`: any entry with `material: true` forces at least `partial`; any `reason: "auth_failed"` or `"unfetchable"` forces `degraded`.
- **R5 — Fixed reason codes.** `default_policy`, `operator_excluded`, `not_present`, `auth_failed`, `unfetchable`, `too_large`, `unsupported`.
- **R6 — Completeness is part of identity.** A `partial` and a `complete` snapshot of the same commit are genuinely different artifacts and must have different digests. This is intended.
- **R7 — No silent partial success.** `partial` or `degraded` must never render as a green verified outcome; see the outcome derivation below.
- **R8 — The digested document owns the object list.** `bundle_objects` / `bundle_index` are derived indexes for GC and queries only. This resolves ADR-0005: the bundle remains authoritative, and the database may hold a compact index.
- **R9 — `objects[]` enumerates stored objects, not source files.** Each entry's `path` is a storage key. In git mode the committed file list is derived from `source.tree` and is never duplicated into `objects[]`; in tar mode the tarball is a single object. `manifest` is a field with its own `manifest_sha256` and is not also listed as an object. This removes the double-counting that made the v1 object list ambiguous.

### Outcome derivation (normative; referenced by ADR-0010 R3)

| Outcome | Conditions |
|---|---|
| `failed` | L1 (integrity) fails, or any executed required check fails |
| `partial` | L1–L4 pass **and any of**: no non-trivial L5 check passed; snapshot completeness is `partial`/`degraded`; the manifest declares `hermetic: true` but the install used the network |
| `verified` | L1–L4 pass, ≥1 non-trivial L5 check passed, completeness is `complete`, and no `hermetic: true` claim is contradicted |

A **non-trivial** L5 check is one that observes the built artifact (process exit with a meaningful result, HTTP probe against the built app, migration application, contract test). A denylist of no-ops (`true`, `:`, `exit 0`, `echo`, bare `ls`) is maintained in the verifier; a manifest whose only L5 checks are trivial yields `partial`.

### Working-tree capture (scope decision)

This ADR establishes the **contract**, not the mechanism. It requires:

- committed state always;
- working-tree state (staged/unstaged/untracked) captured when the project enables `capture.working_tree`, with the secret-scan caveat recorded as a limitation;
- LFS and submodules captured or explicitly marked `degraded` with the reason code.

Whether the MVP implements working-tree capture is a product decision tied to whether the agent-checkpoint job is in scope. Until it is implemented, `completeness.excluded` must carry `working_tree` with `reason: "default_policy"` and `material: true`, and every snapshot of a dirty working tree must report `partial`.

## Rationale

- Separating identity from capture metadata fixes four specifications at once (dedupe, idempotency, state machine, immutability) with one schema change.
- Putting completeness inside the digest means the claim cannot be stripped: a verifier that recomputes `content_digest` sees exactly what was captured.
- Making completeness part of identity forces the product to represent the honest middle state instead of choosing between a false "complete" and no record at all.
- R8 resolves ADR-0005 without a migration: the bundle is authoritative, and the database index is disposable.

## Trade-offs

- Verification must recompute the digest over a structured content set rather than a single document; the canonical bytes must be stored exactly (ADR-0010 R4) or verification fails.
- Two artifacts of the same commit (partial and complete) now coexist with different digests, which requires explanation in the UI.
- Adding a content class later requires `bundle_version: 3`; the digest input is closed to additive change.
- Working-tree capture, if enabled, increases secret-exposure risk and forces the scanner to be documented as best-effort.

## Consequences

- `SCHEMA-REGISTRY.md` §2 is rewritten: `bundle.v2.json` with `content_digest`, a `capture` block, and a required `completeness` block. `bundle.v1.json` remains documented but is not emitted (no v1 bundles exist).
- `DATA-MODEL.md` §2.7 changes: `content_digest bytea NOT NULL UNIQUE (workspace_id, content_digest)`; `snapshot_id` stays the PK; `source_commit` widens to 64 hex (SHA-256 Git).
- `SRS.md` §3.2's digest step and invariant are rewritten; the "never `complete` unless…" invariant is extended to completeness.
- `PRD.md` §1 and FR-003 stop claiming "complete"; FR-023's support badges are extended to completeness states.
- The CLI must print excluded classes on every snapshot, not only on warnings.
- `RECEIPT` v2 gains `snapshot_completeness`, which is copied verbatim from the bundle (ADR-0010).

## Reversal conditions

Never revert to a digest that varies with capture time. If a new content class (for example, container images or generated artifacts) must enter identity, publish `bundle_version: 3` with a new digest input and a migration note; do not mutate v2. If working-tree capture proves unsafe in practice, disable it by policy — the completeness contract then reports `partial`, which is the correct outcome rather than a silent one.
