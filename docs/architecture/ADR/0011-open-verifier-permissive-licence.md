# ADR-0011 — Ship the Open Verifier Under a Permissive Licence

**Status:** Proposed
**Date:** 2026-12-03
**Amends:** ADR-0009 (licence only; the decision to publish schema and verifier stands)
**Related:** ADR-0006, ADR-0010

## Context

ADR-0009 decided to publish the receipt schema, canonicalization rules, test vectors and an open-source verifier, on the reasoning that "trust in a small vendor is the primary adoption barrier; openness is the cheapest credible answer". The reasoning is correct and is the strongest strategic decision in the package.

The licence was never reconciled with the repository. ADR-0009 commits to "an Apache-2.0/MIT verifier CLI". The repository is `AGPL-3.0-only` (`LICENSE`, `package.json`), with no CLA and no DCO.

The conflict is not cosmetic:

- The verifier's whole purpose is to be embedded in *other people's* pipelines — an auditor's script, a client's handover check, a competitor's compatibility test, an agency's CI. AGPL's network-copyleft obligations deter exactly that class of adopter, and legal teams routinely prohibit AGPL dependencies in tooling.
- A verifier that cannot be adopted without a licence review does not become an interchange format; it becomes a Permahub-only artifact with published text.
- The canonicalizer already lives in `packages/shared` (`canonicalize()` at `src/index.ts:79`), which is AGPL. Shipping the verifier therefore requires either extracting that code or reimplementing it — a decision that must be made deliberately rather than discovered at release.

There is a second-order issue: a verifier is a security-relevant artifact, and Apache-2.0's express patent grant matters when an auditor or a large vendor adopts it. MIT is simpler but silent on patents.

## Problem

Under what licence should the schema, test vectors and verifier ship, and how should that be separated from the AGPL application so the boundary is enforceable rather than aspirational?

## Options

1. **AGPL everywhere (status quo).** Simplest to administer; defeats the adoption strategy.
2. **Application stays AGPL-3.0; verifier, schemas and vectors ship Apache-2.0 as a separate package with its own `LICENSE`, under a DCO.** One-way dependency: the app may depend on the verifier package, never the reverse.
3. **Relicense the whole repository to Apache-2.0.** Cleanest licence story, but gives away the product and is impossible without contributor consent for existing code.
4. **MIT for the verifier.** Minimal friction, no patent grant.
5. **Dual licence the verifier (Apache-2.0 or commercial).** Adds sales complexity for an artifact whose purpose is ubiquity.

## Decision

Option 2.

1. **New package `packages/verify` (and its own published artifact `permahub-verify`) ships under Apache-2.0**, containing: the receipt/bundle/manifest JSON Schemas, the JCS canonicalizer, the Ed25519 verification path, the historical schema versions, and the normative test vectors.
2. **The application remains AGPL-3.0-only.** No change to `LICENSE`.
3. **The dependency direction is enforced:** application → verifier, never verifier → application. The verifier must not import from `packages/shared`, `packages/cli`, `packages/worker` or `apps/*`. A CI check fails the build on any such import.
4. **`canonicalize()` moves into the verifier package** (or is reimplemented there from the RFC 8785 rules, with the existing test vectors as the oracle). `packages/shared` may re-export it for the app, which keeps one implementation and one vector rather than two divergent copies.
5. **DCO, not CLA.** Every commit to the verifier carries `Signed-off-by`. No copyright assignment, so adopters can fork without permission.
6. **The verifier's README states the trust boundary in one paragraph**: what a valid signature proves, what `trust_model` means, and that a `verified` outcome is not a warranty (ADR-0010 R1–R2).

## Rationale

- It is the only option that preserves both the product licence and the adoption strategy.
- Apache-2.0 is the licence enterprise and auditor legal teams are most likely to approve without a negotiation, and it carries an explicit patent grant that MIT lacks.
- A one-way dependency rule makes the separation auditable in CI, so it cannot rot.
- Moving the canonicalizer into the permissive package avoids the worst outcome: two canonicalizers that drift and produce receipts each other cannot verify.

## Trade-offs

- Two licences to administer, and contributors must understand which tree they are touching.
- Extracting the canonicalizer is real work and a compatibility risk; it must be done against the published vectors, not by copy-paste.
- A permissive verifier can be embedded by a competitor. That is the intended outcome: the format, not the code, is the asset.
- Apache-2.0 requires NOTICE handling for any bundled third-party code — an obligation the AGPL-only repo did not have.

## Consequences

- `LICENSE` at the repository root is unchanged; `packages/verify/LICENSE` is added.
- `SCHEMA-REGISTRY.md` §6 rule 1 ("one schema source of truth; generate TypeScript and Rust types") is enforced from the verifier package, which becomes the schema owner.
- CI gains two checks: (a) no verifier → application imports; (b) the verifier reproduces every published vector in TypeScript and Rust.
- Any future "open" surface (SARIF output, CI action wrapper, WASM verifier) inherits Apache-2.0 by default.
- ADR-0009's consequence "verifier repo with conformance tests and the published vector" now has a licence and an owner.

## Reversal conditions

Never close the verifier. If Apache-2.0's NOTICE or patent-clause obligations prove unworkable for a specific adopter, dual-license that package as Apache-2.0 **or** MIT rather than narrowing it. Relicensing the whole application to a permissive licence requires a separate ADR and contributor consent; this ADR does not authorize it.
