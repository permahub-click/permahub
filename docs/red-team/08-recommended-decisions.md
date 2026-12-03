# 08 — Recommended Decisions

**Purpose:** convert findings into decisions. This document does not modify accepted ADRs; where a decision must change it proposes a superseding ADR.

**Rule applied:** a decision that the evidence supports is kept, even if it is unpopular. A decision that the evidence contradicts is marked for supersession, even if it is load-bearing.

---

## 1. Decision ledger

### 1.1 ADRs

| ADR | Evidence verdict | Decision |
|---|---|---|
| **0001** Reposition to software continuity; retire permanent hosting | **CONFIRMED.** v1 is capped at 95 KB/asset and ~10 MiB lifetime free; free alternatives are better; public-by-construction excludes commercial code | **KEEP AS IS** |
| **0002** Modular monolith + PostgreSQL | **CONFIRMED.** Correct for a 2-person team | **KEEP AS IS** |
| **0003** Verify in customer CI | **CONFIRMED as the right call** — but its *consequences* (scheduler queue, run timeouts, heartbeat, missed-run detection) were never reconciled with it | **KEEP DECISION; SUPERSEDE THE RUN-MODEL CONSEQUENCES** → ADR-0013 |
| **0004** BYO bucket default | **CONFIRMED as design; UNSUPPORTED as demand** (E6 not run; ADR's own reversal condition concedes this) | **KEEP; run E6 before managed storage is built** |
| **0005** Object lists in `bundle.json` | **UNRESOLVED.** Status "Proposed" while `DATA-MODEL` §7 implements the outcome | **DECIDE EXPLICITLY** (recommend: accept, with the content-digest fix below) |
| **0006** Freeze receipt v1 (Ed25519 over JCS) | **Crypto CONFIRMED by execution; trust model UNDEFINED; two fields make v1 unable to carry the claim** | **KEEP v1 FROZEN; ADD RECEIPT v2** → ADR-0010 |
| **0007** No LLM in the critical path | **CONFIRMED.** Best decision in the package | **KEEP AS IS** |
| **0008** Arweave as optional anchor | **UNSUPPORTED.** No schema, no cost line, no verification procedure, no customer demand | **DOWNGRADE to "Deferred / not accepted"** → ADR-0012 |
| **0009** Publish the schema and open verifier | **CONFIRMED and under-prioritised.** The only credible differentiator | **KEEP; RAISE TO P0** — but resolve the licence conflict → ADR-0011 |

### 1.2 Product documents

| Document | Verdict | Action |
|---|---|---|
| `FINAL-STRATEGIC-DECISION.md` | Directionally sound; confidence honestly MEDIUM-LOW | **KEEP as the strategy memo**; strike §7 USP, revise §15 pricing, revise §17 gates |
| `PRD.md` | Unbuildable as written (§12 digest, smoke default, MVP scope) | **REVISE** per §4 below |
| `SRS.md` | Best-constructed document in the package | **REVISE**: run model, completeness, verification levels, exit codes |
| `competitive-intelligence/01–03` | Contains a materially false "no direct competitor" claim and an axis-biased quadrant | **REVISE**: add GitProtect/Rewind/Cloudback/Veeam/RH; replace quadrant with the L1–L6 matrix |
| `market-research/02-market-sizing.md` | Prior SAM is an unpenetrated TAM: ~1.6× unit effect, ~20× only at ≤8% penetration | **REPLACE** with the organization/project model in `02` §6 |
| `business/PRICING-STRATEGY.md`, `UNIT-ECONOMICS.md`, `05-business-model.md` | Priced against the wrong anchor; GM and churn optimistic | **REVISE** per `07` |
| `product-strategy/03-usp-and-moat.md` | USP false; moat analysis honest | **REVISE** USP only |
| `engineering/DATA-MODEL.md`, `SCHEMA-REGISTRY.md` | Real conflicts (digest determinism, jsonb, missing tables) | **REVISE** before any code |
| `implementation/*` | 96 P0 days and dated milestones presented as committed before gates | **GATE**: no implementation ticket until G1/G2 pass |
| `design/*` | Copy overclaims ("get a working project back, fast") | **REVISE** copy per `03` §5 |
| `ai/*` | Sound principles; agent checkpointing unserviceable | **KEEP principles; move checkpointing out of MVP** |

---

## 2. The correct MVP

**One sentence:** a CLI plus one CI action that snapshots a Node/PostgreSQL project **honestly**, rebuilds it in a clean container, and emits an offline-verifiable record that states exactly what ran, what passed, and what it cannot prove.

### 2.1 In scope (and nothing else)

| # | Capability | Non-negotiable detail |
|---|---|---|
| 1 | `init` → `permahub.yaml` | Detect stack, package manager, lockfile, runtime, services, build command. **Require the user to enter one smoke check.** Print what will be excluded |
| 2 | `snapshot` | Committed tree **+ working-tree delta** (temp index), LFS fetch, submodule recursion, `require_artifacts` globs. Emit a **completeness block** with `complete`/`partial`/`degraded` |
| 3 | Content-addressed storage | BYO S3/R2 only. `content_digest` over content only (no ULID, no timestamp) |
| 4 | Secret scan **on the working tree** | Block on high-confidence patterns; state clearly that scanning is best-effort, especially for uncommitted files |
| 5 | `verify` in GitHub Actions | Pinned image **by digest**; lockfile-only install; **record whether the install was hermetic or network-dependent**; build; run the declared checks; record L1–L5 coverage |
| 6 | Rebuild record v2 | `trust_model`, `ci_binding` (repo/workflow/run/commit), `verification_levels`, `snapshot_completeness`, `limitations` as a fixed enum, exact canonical bytes stored |
| 7 | Offline verifier | Cross-language parity (TS + Rust), published schema, published vector, **licence permitting adoption** |
| 8 | `restore` | Non-destructive, integrity-first, `RESTORE.md` enumerating exclusions and network requirements |
| 9 | `export` | Account-free, with an honest statement of what it still needs (registries, LFS origins) |
| 10 | `--json` + stable exit codes | One taxonomy, defined once, in the schema registry |

### 2.2 Explicitly out of MVP (unchanged from the package, plus additions)

Scheduling, drift detection, billing, teams/roles, web console, MCP server, managed storage, client-side encryption, GitLab, multi-service compose, non-Git fallback, Arweave anchoring, enterprise anything, **and the agent-checkpoint workflow** (it requires the capture mechanism in `04` §4.1 and a validation result that does not yet exist).

### 2.3 Why this is the right cut

It is the only scope in which every claim is true. It is also the only scope that can be finished in 8–10 weeks by two engineers (the P0 estimate of 96 days is credible for this subset; the package's own P0 included control-plane, scheduler and billing work that belongs to a later phase).

---

## 3. What to remove

| Remove | Reason |
|---|---|
| "Complete buildable state" | FALSE (`RT-002`) |
| "The only tool that proves a project restores" | FALSE (`RT-001`) |
| "Proves recovery" / "recovery assurance" as a product claim | UNSUPPORTED (`RT-005`) |
| The word "PASS" as a green badge | Replaced by explicit L1–L5 coverage (`RT-016`) |
| "Signed receipt" as a trust claim under a customer-held key | Replaced by `trust_model` (`RT-032`) |
| The market-sizing model | Unpenetrated TAM labelled SAM; scenario range in `02` §6.3 (`RT-012`) |
| The $49/$199/$1,500 price ladder as a *decided* price | Untested against a $10/mo anchor (`RT-007`) |
| The 18-month, 4-release roadmap as a commitment | Presents unvalidated strategy as plan (`RT-014`) |
| Arweave anchoring | No schema, no demand, no verification path (`RT-065` → deferred) |
| The agent-checkpoint thesis from MVP and from the fundraising narrative | Unservable by the capture design (`RT-028`) |
| The positioning quadrant | Replaced by the L1–L6 capability matrix (`03` §3.1) |
| The "receipts verified externally ≥50" metric | Unmeasurable offline (`RT-049`) |
| The North Star "verified in last 30 days" | Conflicts with retention (`RT-062`) |

---

## 4. What must be redesigned

1. **Snapshot identity.** Split `content_digest` (stable, dedupe-able) from capture metadata (ULID, timestamp). Without this, dedupe, idempotency and "same inputs ⇒ same digest" are all broken (`RT-043`).
2. **Snapshot completeness.** Working tree, LFS, submodules, required ignored artifacts, with a derived status that gates the badge (`RT-003`, `RT-023`, `RT-024`, `RT-027`).
3. **Verification capability model.** L1–L6 as normative, with per-level coverage recorded on the record (`03` §3).
4. **Run model.** Replace the queue/runner state machine with dispatch → observation (`RT-044`).
5. **Receipt trust model.** Pick one primary model, declare it, and only claim third-party verifiability under `keyless` (`05` §3).
6. **Receipt storage.** Persist the exact canonical bytes; `jsonb` is an index, not the signed artifact (`RT-038`).
7. **Pricing and packaging.** Organization-based, re-anchored to the substitute set (`07` §1).
8. **Validation plan.** Add the three experiments the package is missing (§5 E8–E10).
9. **Licence.** The verifier must be permissively licensed (Apache-2.0) or the open-verifier strategy fails (`RT-047`).

---

## 5. Minimum customer validation (revised)

The package's E1–E7 are good. They are insufficient in three specific ways, each of which can kill the business.

### 5.1 Keep (unchanged)

| ID | Test | Kill threshold |
|---|---|---|
| E1 | 20 interviews, concrete rebuild/restore failure in 12 months | <25% → stop the thesis |
| E2 | 8 paid concierge rebuilds at $250–500 | <2 paid → stop |
| E3 | 10 unaided trials, time-to-first-record <15 min | <7/10 → stay high-touch |
| E4 | Van Westendorp + real checkout at three prices | median <$25 → re-price |
| E5 | Agent usage over 2 weeks | <2 weekly users → drop MCP |
| E6 | BYO vs managed onboarding completion | <30% BYO → managed default |
| E7 | 3 agency handovers accepted by clients | <2 → agency thesis weak |

### 5.2 Add (new, and higher priority than E5)

**E8 — Satisficing-bundle confrontation (must run inside E1).**
Show each interviewee two invoices side by side: Cloudback ($10/mo, 10 repos, restore) and GitProtect ($18–50/mo, restore testing + DR reports), then the proposed Permahub price. Ask them to choose and explain.
*Success:* ≥40% choose Permahub at ≥$29 and articulate a reason that is **not** "it's a backup".
*Failure:* they choose a cheaper substitute or cannot distinguish → the differentiation is not real, and the product must move to a segment where the substitute is not credible (agencies with client obligations, or regulated buyers).

**E9 — FAIL-response test (the retention killer).**
Instrument 10 teams with a weekly verification for 4 weeks, then inject one **plausible, non-trivial failure** (e.g. a yanked dependency version). Measure: did anyone open the alert within 24 h? Did anyone act? Did anyone mute or disable?
*Success:* ≥5/10 act within 24 h.
*Failure:* ≤2/10 → the product is wallpaper; scheduling cannot be the retention mechanism and the subscription model is invalid.

**E10 — Forcing-function discovery (the highest-value research in the package).**
Interview 5 auditors/bookkeepers, 3 cyber-insurance brokers, and 3 agency clients' procurement contacts. Question: *"Would you accept a machine-verifiable rebuild record as evidence, and what would you require it to contain?"*
*Success:* ≥1 named party states a requirement that a receipt could satisfy → recurring demand exists.
*Failure:* none → the business is a discrete service, and pricing must be per-engagement.

**E11 — Handover pilot (direction C).**
Sell 3 handover packages at $1,500–4,000 each (not a subscription). Measure time saved and client acceptance.
*Success:* ≥2 accepted and ≥30% time saved → direction C is a viable alternative or complement.

### 5.3 Sequencing

```
Week 1–2  E1 (with E8 embedded) ──► G1 pain + G2a differentiation
Week 2–4  E2 concierge + E10 forcing function ──► G2 willingness to pay
Week 3–6  E3 vertical slice + E9 FAIL response ──► G3 activation + G4 retention signal
Week 4–6  E4 pricing, E11 handover, (E5 agent only if time)
```

**Do not write product code before E1+E8 and E2 return.** The package already says this in `ROADMAP.md` Phase 0 and then contradicts it with a dated 12-week build plan. The gate must be operational, not aspirational.

---

## 6. Proposed superseding ADRs

These are proposals. Per `docs/architecture/ADR/README.md`, decided ADRs are never edited; a new ADR supersedes.

### ADR-0010 — Receipt v2: Declare the Trust Model; Store Canonical Bytes
**Status:** Proposed. **Supersedes:** ADR-0006 in part (the receipt body fields; v1 remains frozen and verifiable).
Adds `trust_model` (`self`/`notary`/`keyless`), `issuer_identity`, `ci_binding`, `runner_evidence`, `nonce`, `claim_scope`, `verification_levels`, `snapshot_completeness`, and a fixed `limitations` enum. Defines the exact sentence a signature attests to. Mandates storage of the exact canonical bytes. **Rule:** only `keyless` receipts may be described as independently verifiable evidence.

### ADR-0011 — Open Verifier Under a Permissive Licence
**Status:** Proposed. **Amends:** ADR-0009 (licence only).
The verifier, schema and test vectors ship under Apache-2.0, independent of the AGPL application, with a DCO and no CLA requirement. Rationale: an AGPL verifier defeats the adoption strategy that is ADR-0009's entire point.

### ADR-0012 — Defer Blockchain Anchoring
**Status:** Proposed. **Supersedes:** ADR-0008.
Arweave anchoring is removed from scope until a customer requires independent existence proof. No schema, cost line or verification procedure exists; anchoring does not serve the recovery job and imports price volatility.

### ADR-0013 — Verification Is Dispatched and Observed, Not Queued
**Status:** Proposed. **Supersedes:** ADR-0003's consequences (§ scheduler queue, runner capacity, heartbeat, timeouts).
The control plane dispatches to CI and records observations. Timeouts are CI-side and asserted in the receipt. `queued/running/timed_out` are replaced by `dispatched/observed/missed/dispatch_failed`.

### ADR-0014 — Snapshot Content Identity and Completeness Contract
**Status:** Proposed. **Supersedes:** ADR-0005 in part.
`content_digest` covers content only (object hashes + manifest hash + source tree/commit); `snapshot_id` and `created_at` live outside the digest. Every snapshot carries a derived completeness status (`complete`/`partial`/`degraded`) with an itemised exclusion list, copied verbatim into the receipt.

---

## 7. Conditions for proceeding

`PROCEED WITH CONDITIONS` becomes `PROCEED` only when all of the following hold.

**Blocking (before any product code):**
- **C1.** USP, positioning, README and every public surface rewritten per `03` §5. No "proves", "complete", "only", "recovery".
- **C2.** `content_digest` vs capture-metadata split decided and written into the schema registry (`RT-043`).
- **C3.** Snapshot completeness contract written and accepted (`04` §3), including the working-tree decision.
- **C4.** One receipt trust model chosen and documented; `trust_model` added to the schema (`05` §3).
- **C5.** Market sizing replaced with the organization/project model, with penetration stated as a band and flip points, never a single SAM; pricing re-anchored to the substitute set (`02` §6, `07` §1).

**Blocking (before any paid plan):**
- **C6.** E1 + E8 pass: ≥40% report a concrete failure **and** ≥40% choose Permahub over a cheaper substitute at ≥$29 with a non-backup reason.
- **C7.** E2 passes: ≥4 of 8 concierge rebuilds convert to paid.
- **C8.** E9 passes: ≥5/10 teams act on an injected failure within 24 h.

**Blocking (before any third-party trust claim):**
- **C9.** Verifier shipped under a permissive licence with cross-language parity and the published vector.
- **C10.** Key history + revocation schema published; `keyless` binding implemented if third-party reliance is claimed.

**Non-blocking but required before GA:** traceability pass (§`06` §3), data-model reconciliation (`06` §2), support-cost model at 82% GM, and the licence resolution.

---

## 8. Final recommendation

> ### `PROCEED WITH CONDITIONS`

**What proceeds:** validation only — E1/E8, E2, E10, E11, then a 10-week, one-stack vertical slice that produces an **honest** rebuild record and an offline verifier.

**What does not proceed:** the 18-month roadmap, the $49/$199 price ladder as decided, the market-sizing document, the agent-checkpoint narrative, and any public claim that Permahub "proves recovery" or captures "complete" state.

**Why not `PIVOT`:** the job is real, no reviewed product performs build-level reconstruction with offline third-party-verifiable evidence, the technical approach is feasible with two people and near-zero capex, and the cryptographic core is already proven by execution. Those are genuine assets.

**Why not `PROCEED`:** the headline claim is false, the prior market figure is an unpenetrated TAM (a ~20× gap needs a ≤8% penetration assumption), the price is 2–5× above the substitute, break-even is a knife-edge the base case straddles, the snapshot cannot capture the state its growth thesis depends on, and no customer has been interviewed.

**Trigger for downgrading to `REPOSITION`:** if E1 passes but E8 and E2 fail (pain is real, willingness to pay at a differentiated price is not), the correct move is direction C — discrete, per-engagement handover and reconstruction packages for agencies and acquirers, sold at $1,500–4,000 per engagement, with no subscription pretence. That product is smaller, immediately sellable, and uses the same engine.

**Trigger for `STOP`:** if E10 finds no third party willing to accept the evidence **and** E2 shows no willingness to pay for a rebuild **and** the vertical slice cannot reach a passing rebuild on one stack in 10 weeks. In that case the honest conclusion is that build reconstruction is a feature of CI platforms, not a company.
