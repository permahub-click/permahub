# ADR-0010 — Receipt v2: Declare the Trust Model and Store Canonical Bytes

**Status:** Proposed
**Date:** 2026-12-03
**Supersedes:** ADR-0006 in part (the receipt body fields only; ADR-0006's cryptographic decision stands)
**Related:** ADR-0009 (open schema and verifier), ADR-0013 (run observation), ADR-0014 (content identity and completeness)

## Context

ADR-0006 froze receipt v1 on 2026-12-02: plain JSON, JCS canonicalization, Ed25519, offline verification. That decision is sound and has been independently validated — the published test vector reproduces byte-for-byte and verifies under a separate Ed25519 implementation (`docs/red-team/01-strategic-red-team.md` §2).

The adversarial audit then found that v1 cannot carry the claim the product makes about it:

1. **Key custody is contradictory.** `docs/product/PRD.md` §17.2 states, in one sentence, both that "the private key never leaves the customer environment for customer-signed receipts" and that "managed signing uses per-workspace keys in a KMS". These have opposite security properties.
2. **Under a customer-held key, the customer can mint any PASS** — the signature is valid because the signer wrote the body. The receipt is a self-attestation.
3. **Under a Permahub-held key, the control plane notarises a claim it never observed.** ADR-0003 executes verification in the customer's CI; the API receives a body and a token, not a run.
4. **`issuer: "customer"` has no identity binding**, so a receipt does not say *which* customer asserted it.
5. **No CI binding and no freshness.** `external_run_url` exists only in the database (`DATA-MODEL.md` §2.9) and is absent from the schema, and there is no nonce. The schema also cannot say whether a run happened in CI or offline, so an air-gapped local verification is indistinguishable from a dispatched one.
6. **No key lifecycle.** Key history, revocation and discovery are required by ADR-0006 and ADR-0009 but have no schema, no table, and only a P2 one-day backlog story.
7. **Storage can invalidate valid signatures.** `DATA-MODEL.md` §2.11 stores `body jsonb`; PostgreSQL reorders keys and normalises numeric representation, so re-canonicalising a stored body can produce different bytes and fail verification.
8. **`result: "pass"` overclaims.** A receipt with integrity and build checks only is a valid PASS, yet reads as "the project recovers".

Receipt v1 has no production artifacts, so replacing it costs nothing today. It must nevertheless remain frozen and verifiable forever for external implementers.

## Problem

What must a receipt contain, and what must it say about itself, so that a third party can tell the difference between a self-attestation, a notarised claim, and independently attested execution — without Permahub's servers?

## Options

1. **Keep v1 and add fields.** Rejected: mutates a frozen schema and breaks every signature.
2. **Receipt v2 with an explicit `trust_model`, CI binding, verification coverage and completeness; v1 remains supported.** The signature scheme is unchanged.
3. **Abandon Ed25519/JCS for Sigstore keyless only.** Rejected: it would make offline verification depend on a certificate chain and a log, and would discard a working, simple primitive.
4. **Drop signed receipts; publish CI logs instead.** Rejected: logs are mutable, unverifiable offline, and not portable.

## Decision

Option 2. Emit **receipt v2** for all new records, keep v1 verification supported forever, and make the trust model explicit and machine-readable.

### Required additions to the signed body

| Field | Type | Purpose |
|---|---|---|
| `trust_model` | `"self"` \| `"notary"` \| `"keyless"` | Tells the verifier what the signature is worth |
| `issuer_identity` | `{kind, subject, issuer_url, fingerprint}` | Binds the issuer to a workspace or a CI identity |
| `executor` | `"ci"` \| `"local"` | Whether the rebuild ran in CI or offline; `local` may omit `ci_binding` |
| `ci_binding` | `{provider, repository_id_hash, workflow_ref, run_id, run_attempt, commit}` | Binds the record to an actual CI run; required when `executor == "ci"` |
| `runner_evidence` | `{kind: "none"\|"sigstore_bundle", ref}` | Independent execution evidence where available. A hash of a bearer token proves possession of a string, not execution, and is not permitted |
| `nonce` | string (verifier-supplied or CSPRNG) | Presentation freshness; prevents silent replay |
| `verification_levels` | array of `L1`–`L5` | Exactly which levels executed (see ADR-0014 and `docs/red-team/03` §3) |
| `snapshot_completeness` | `{status, captured[], excluded[]}` | What the snapshot did and did not capture (ADR-0014) |
| `outcome` | `"verified"` \| `"partial"` \| `"failed"` | Replaces `result` |
| `limitations` | fixed enum, ≥1 | Machine-readable scope of the claim |
| `key_discovery_url` | string | Where to fetch key history and revocation |

### Rules

- **R1 — The signature attests one sentence, and nothing more.** "The holder of `issuer_key_id` asserted the exact canonical bytes of this body at signing time." Not that the events occurred, not that the environment was as described, not that the software functions.
- **R2 — Only `trust_model: "keyless"` may be described as independently verifiable evidence.** `notary` may be described as notarised. `self` is a record. Marketing, UI badges and sales material inherit this rule verbatim.
- **R3 — `outcome` is derived, never asserted.** `verified` requires L1–L4 passed, at least one non-trivial L5 check passed, `snapshot_completeness.status == "complete"`, and no false hermetic claim. Anything less is `partial`. Normative table in ADR-0014 §"Outcome derivation".
- **R4 — Store canonical bytes.** `receipts` gains `body_canonical bytea NOT NULL`. `body jsonb` becomes a query index only; verification always runs over `body_canonical`. The signed bytes are never re-derived from `jsonb`.
- **R4b — Re-canonicalization is an equality check.** A verifier parses the record, re-canonicalizes the body, and rejects it unless the result matches the recorded `body_sha256`. Producers must emit JCS-normalised numbers. This is what makes R4 enforceable by a third party who holds only the JSON file.
- **R5 — No overclaiming UI.** The verifier must print `trust_model`, `outcome`, `snapshot_completeness` and every `limitations` entry. A green badge must be unreachable for `partial`.
- **R6 — Key history before any reliance claim.** A signed key-history document and a revocation list, both published at `key_discovery_url`, are required before any receipt is offered as third-party evidence. Revocation applies to the key going forward; it does not retroactively invalidate records that were validly signed.
- **R7 — `limitations` must be consistent with `trust_model`.** A `keyless` record may not carry `signature_not_independent`; a `self` record must carry it. The verifier rejects contradictory combinations instead of picking one.

### `limitations` enum (replaces free text)

One closed vocabulary, shared verbatim with `SCHEMA-REGISTRY.md` §3:

`no_data_state`, `no_infrastructure_state`, `no_external_services`, `no_secrets_state`, `network_dependent_install`, `working_tree_excluded`, `lfs_not_captured`, `submodules_not_captured`, `smoke_checks_user_defined`, `trivial_smoke`, `partial_completeness`, `environment_customer_controlled`, `timestamp_self_asserted`, `signature_not_independent`.

`signature_not_independent` is mandatory for `trust_model: self` and forbidden for `keyless` (see R7).

## Rationale

- The cryptographic core is proven; the missing piece is semantics. Adding `trust_model` costs a field and removes an entire class of misrepresentation.
- A verifier that cannot distinguish a self-attestation from keyless attestation is not a verifier; it is a signature checker.
- `outcome: partial` makes the honest middle state representable, which is the only way to retire the false binary of PASS/FAIL.
- Storing canonical bytes removes a latent bug that would fail valid receipts in production and be extremely hard to diagnose.
- Because no v1 receipts exist, v2 can be the first implementation with zero migration cost, while v1 remains a compatibility floor.

## Trade-offs

- More fields to produce and validate; the producer must know the CI identity, which couples the CLI to CI providers.
- Keyless attestation is materially more work (OIDC exchange, certificate handling, log interaction) and may not be achievable for every CI provider in year 1.
- The verifier grows: three trust models, two schema versions, a revocation check.
- `outcome: partial` will disappoint buyers who want a binary answer — that is the point.

## Consequences

- `SCHEMA-REGISTRY.md` gains `permahub/receipt.v2.json` (additive, co-existing with v1) and a second test vector covering `partial`, a missing check kind, and a `jsonb` round-trip with `1200.0`, `1e3` and a 64-bit integer.
- `PRD.md` FR-008, NFR-010 and §12.4 are rewritten; `SRS.md` §3.3, §3.7 and §7.1 are rewritten.
- `DATA-MODEL.md` §2.11 changes (`body_canonical`, `trust_model`, `outcome`, `issuer_fingerprint`); `verification_runs` stops carrying `result` and `duration_ms` (ADR-0013).
- Key-history and revocation documents become P0 for any external claim, not P2.
- The open verifier must render trust model and limitations; a bare "valid signature" output is a defect.

## Reversal conditions

Never re-open v1: it remains frozen and verifiable. If keyless attestation proves infeasible for the supported CI providers, **restrict the claim** (offer `notary`/`self` only, and say so) rather than weakening the fields. Revisit the `outcome` derivation only if a third party publishes acceptance criteria that require a different mapping; that would be v3.
