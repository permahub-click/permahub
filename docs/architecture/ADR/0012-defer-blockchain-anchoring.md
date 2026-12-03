# ADR-0012 — Defer Blockchain Anchoring

**Status:** Proposed
**Date:** 2026-12-03
**Supersedes:** ADR-0008 (the optional Arweave anchor; the provider-neutral bundle decision stands)
**Related:** ADR-0004 (BYO storage), ADR-0010 (trust model)

## Context

ADR-0008 retained Arweave as an optional anchor: write a Merkle root and timestamp to a permanent public ledger so that a bundle's existence at a point in time can be shown independently of Permahub. The structural part of ADR-0008 — provider-neutral, content-addressed bundles in S3-compatible storage, with `StorageRef` separated from `Digest` — is correct and is unaffected by this ADR.

The anchoring half has no implementation and no evidence behind it:

- **No schema.** No field in `bundle.json` or the receipt references an anchor transaction, and no verification procedure is defined.
- **No cost line.** `COST-MODEL.md` §6 mentions "~$44–55/GiB one-off" in a footnote and excludes it from the model.
- **No roadmap item.** It appears in no milestone, no backlog story, and no release gate.
- **No demand.** No customer, design partner or interviewee asked for it; the audit found no forcing function that requires a public ledger.
- **It does not serve recovery.** An anchor proves *existence*, not *restorability*. The recovery job is served by L1–L5 verification, not by a timestamp.

Two further problems were not considered in ADR-0008:

1. **Irreversible public disclosure.** Writing a Merkle root derived from private project content to a permanent, public, immutable ledger is a one-way action. Even a hash can leak information through correlation and confirms possession of specific content. It conflicts directly with erasure obligations (GDPR Art. 17) and with the deletion promise in `PRD.md` FR-022.
2. **Price and dependency exposure.** Paying per byte in a volatile token for a feature nobody asked for imports financial and operational risk into a product whose entire cost model is built on cheap, boring object storage.

## Problem

Should Permahub write anchors to a public blockchain now, and if independent existence proof is ever required, what is the right mechanism?

## Options

1. **Keep ADR-0008 accepted and implement anchoring later.** Leaves an unimplemented commitment in the architecture and a latent privacy problem.
2. **Defer explicitly.** Remove anchoring from scope until a customer contracts for it; keep the provider-neutral bundle.
3. **Replace anchoring with a transparency log** (Rekor-style) as the mechanism for independent existence and time.
4. **Remove the concept entirely, including from ADR-0008's rationale.**

## Decision

Option 2, with Option 3 named as the preferred mechanism if the need ever materialises.

1. Anchoring is **deferred**, not accepted. The ADR index records ADR-0008 as superseded in part by this ADR; ADR-0008's own text and status line are left untouched, so a decided ADR is never rewritten after the fact.
2. **No anchor field** is added to `bundle.json` or the receipt. Nothing in the schema reserves space for one.
3. If independent existence or ordering is required later, the default mechanism is a **transparency log entry** (append-only, auditable, no token, no permanent public disclosure of hashes of private content), not a blockchain anchor. Note that ADR-0010's `keyless` model may use a transparency log to prove *when a key signed*; that is a different question from proving that a *bundle existed*, and this ADR does not block it.
4. **Arweave (or any permanent public ledger) is only reconsidered** if a specific customer contracts for it, a legal review accepts the irreversibility, and the customer explicitly consents to publishing a root derived from their content.
5. The structural benefits of ADR-0008 are retained unchanged: provider-neutral bundles, content addressing, `StorageRef`/`Digest` separation, and S3-compatible storage as the primary.

## Rationale

- An accepted ADR with no schema, no cost line, no roadmap item and no demand is not a decision; it is an aspiration that makes the architecture look larger than it is.
- Anchoring does not strengthen any claim the product actually makes. The receipt's value is L1–L5 execution evidence (ADR-0010), not notarised existence.
- Irreversibility is incompatible with a product that promises deletion within 30 days. That conflict alone is sufficient to defer.
- A transparency log delivers the legitimate part of the benefit (independent, append-only, verifiable ordering) without price exposure or permanent disclosure.

## Trade-offs

- Loses the "permanently anchored / decentralized" narrative. ADR-0001 already retired that positioning, so the loss is confined to a slide, not a product.
- If a customer requires a blockchain anchor, the work becomes a bespoke integration rather than a designed feature — acceptable, because it would be a bespoke requirement.
- A transparency log, if adopted, introduces its own operational dependency; that is a smaller and more standard risk than a token-priced ledger.

## Consequences

- `ARCHITECTURE.md` removes "anchors optionally to Arweave" from the context diagram and §8 trade-offs.
- `COST-MODEL.md` §6 drops the anchoring line.
- `ROADMAP.md` gains no anchor item (it already had none); `FEATURE-MATRIX.md` row 37 and the "optional anchor" mention in `02-feature-comparison.md` are corrected.
- `PRD.md` §7 N-series gains an explicit non-goal: no permanent public ledger writes.
- The ADR index records the supersession; ADR-0008's text and status line are not edited.

## Reversal conditions

Reconsider only if all three hold: (a) a named customer contracts for independent existence proof; (b) legal review accepts irreversible public disclosure of content-derived hashes, including under erasure obligations; (c) the customer gives explicit, documented consent. If only ordering and time are needed, adopt a transparency log (Option 3) instead.
