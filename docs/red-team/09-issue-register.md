# 09 — Issue Register

**Purpose:** one traceable row per finding. IDs are stable and referenced from `01`–`08`.

**Severity:** `CRITICAL` = invalidates a product claim, the trust model, or the business model; must be resolved before implementation. `HIGH` = will cause rework, a broken promise, or a security/legal exposure. `MEDIUM` = ambiguity or inconsistency that will cause defects. `LOW` = polish, forward-compatibility, documentation.

**Status:** `CONFIRMED` (evidence demonstrates it) · `PARTIALLY CONFIRMED` (true but materially incomplete) · `UNSUPPORTED` (no evidence; may be true) · `FALSE` (evidence contradicts) · `UNKNOWN` (not determinable).

**Blocks:** `Y` = must be closed before product code; `N` = can be resolved during implementation; `G` = must be closed before a paid plan or a public claim (gate).

---

## A. Strategy, market and positioning

| ID | Sev | Status | Affected documents | Evidence | Impact | Recommended resolution | Blocks |
|---|---|---|---|---|---|---|---|
| RT-001 | CRITICAL | FALSE | `product-strategy/03-usp-and-moat.md`; `competitive-intelligence/01`–`03`; `business/GO-TO-MARKET.md`; `product/PRD.md` §1; `FINAL-STRATEGIC-DECISION.md` §7 | GitProtect ships "cost-free test restore to an empty sandbox" and "risk-free DR testing" with SLA reports; Veeam SureBackup performs "Full recoverability testing" scheduled with reports; Veeam Recovery Orchestrator automates and schedules recovery-plan checks/tests with audit reports; AWS Resilience Hub runs pass/fail resilience tests with auto-generated reports; Azure Chaos Studio produces shareable scenario reports as audit evidence. Five products execute restore/recovery verification. | The central USP is indefensible; repeating it in front of a buyer who owns Veeam destroys credibility | Withdraw "only". Replace with the build-level, cross-provider, offline-verifiable claim (`01` §6) | Y |
| RT-002 | CRITICAL | FALSE | `PRD.md` §1/§9 FR-003/US-002; `product-strategy/02-positioning.md` §3; `SRS.md` §3.2 | `git bundle --all` captures committed objects/refs only; staged, unstaged, untracked, LFS, submodule contents and ignored artifacts are absent | "Complete buildable state" is untrue on its face; every downstream claim inherits it | Rewrite as "committed state + declared build recipe"; add completeness reporting (`04` §3) | Y |
| RT-003 | CRITICAL | CONFIRMED | `PRD.md` §12.2; `SRS.md` §3.2; `user-research/01` H1; `PRD-US-006` | Working-tree delta is not in the bundle; digest is computed from bundle.json only, so an unchanged commit yields an unchanged digest and a cached "success" while agent work is ignored | Silent false success; the AI-checkpoint thesis is unservable | Implement working-tree capture (`04` §4.1) or remove the checkpoint job from MVP | Y |
| RT-005 | CRITICAL | FALSE | `PRD.md` §12.3; `positioning.md` §3; `GO-TO-MARKET.md` §2; `USER-FLOWS.md` F5 | PASS = declared commands exited 0 in an operator-controlled environment; no runtime, data or infrastructure verification (PRD §14.4 excludes DB state) | Overclaim of "proves recovery"; legal and reputational exposure on the first false PASS | Adopt the L1–L6 model; rewrite all copy (`03` §5) | Y |
| RT-007 | CRITICAL | CONFIRMED | `PRICING-STRATEGY.md`; `UNIT-ECONOMICS.md`; `05-business-model.md` | Cloudback $10/mo per 10 repos; BackupLABS $9.60; Rewind $4/user/mo; GitProtect $18–50/mo. Permahub Team $49 for 5 projects = 2–5× for the same buyer category | Price resistance at first contact; "backup" comparison the product cannot win on features | Re-anchor pricing to the substitute set; test with invoices present (E8); prefer org-based pricing | Y |
| RT-008 | HIGH | UNSUPPORTED | `product-discovery/*`; `ROADMAP.md`; `IMPLEMENTATION-PLAN.md` | No interviews, surveys or trials were conducted (stated in `01-user-research.md`); yet 96 P0 days, dated milestones and a 25-account beta are specified as commitments | Team builds before validating; the package's own gates become decorative | Freeze implementation tickets behind E1/E8/E2; mark all dates as contingent | Y |
| RT-009 | HIGH | CONFIRMED | `PRD.md` §1/§20; `FEATURE-MATRIX.md`; `ROADMAP.md`; `IMPLEMENTATION-PLAN.md` | Scheduling, export, billing, web console, MCP and managed storage each have 2–4 different release assignments; the MVP cut line includes two items its own table marks V1 | No enforceable definition of MVP; scope creep is structural | One MVP scope table, one owner, delete the others (`08` §2) | Y |
| RT-011 | MEDIUM | PARTIALLY CONFIRMED | `PRD.md` §3; `user-research/01` §4.1 | GitHub Actions artifacts default to 90 days — but retention is configurable to 400 days for private repos | The "artifacts expire in 90 days" premise is true by default, weaker as a structural argument | Keep the fact; stop implying retention is impossible; lead with "artifacts are not a recovery plan" | N |
| RT-012 | HIGH | PARTIALLY CONFIRMED | `market-research/02-market-sizing.md` | The prior ~$650M SAM is an unpenetrated TAM: converting to organizations is only a ~1.6× effect ($407M ceiling). The ~20× gap exists only if ≤8% of serviceable orgs ever pay, and falls below 5× at ≥32% | The package cannot state an addressable market without also stating a penetration assumption; the ~$2.0B planning TAM is ~5× the org-based ceiling | Replace with the scenario table in `02` §6.3; report a ceiling plus a penetration band, never a single SAM | Y |
| RT-013 | HIGH | PARTIALLY CONFIRMED | `market-research/02`; `UNIT-ECONOMICS.md`; `COST-MODEL.md` | Accounts needed spans 386 (90% GM / $95 ARPA) to 604 (78% / $70); the base ~450 straddles it — clearing at the package's inputs, ~12% short at 82% / $80. Flip points: $89.43 ARPA or 91.7% GM. Cumulative burn ~$0.3–0.65M | The plan is fragile, not structurally unviable; the earlier "never reaches break-even" was too strong | Model break-even as a grid with flip points; state funding need separately from break-even timing | Y |
| RT-014 | HIGH | CONFIRMED | `ROADMAP.md`; `IMPLEMENTATION-PLAN.md`; `RELEASE-PLAN.md`; `ENGINEERING-BACKLOG.md` vs `FINAL-STRATEGIC-DECISION.md` | Strategy memo says "conditional on G1–G5, MEDIUM-LOW confidence"; the plans are unconditional and dated | Contradictory instructions to the founder and to any engineer | Gate all plans on G1/G2; label dates "contingent" | Y |
| RT-065 | MEDIUM | UNSUPPORTED | `architecture/ADR/0008`; `ARCHITECTURE.md`; `COST-MODEL.md` §6 | Arweave anchoring is "Accepted" but has no schema, no cost line, no verification procedure and no demand evidence | Unbounded scope and price volatility for no recovery benefit | Propose ADR-0012 to defer | N |

## B. Product semantics

| ID | Sev | Status | Affected documents | Evidence | Impact | Recommended resolution | Blocks |
|---|---|---|---|---|---|---|---|
| RT-016 | HIGH | CONFIRMED | `SCHEMA-REGISTRY.md` §1/§3; `PRD.md` §12.3 | `smoke` is not in the manifest's `required`; `checks.minItems = 1`; `allow_no_smoke: true` yields a valid PASS with integrity only | A green badge can mean "the hashes matched" | Per-kind minimums; `PARTIAL` result; detect no-op checks | G |
| RT-017 | HIGH | UNSUPPORTED | `PRD.md` §1; `positioning.md`; all marketing | "Verified" is never bound to an object, environment or observer | Buyers infer application/runtime verification | Always bind the verb; adopt L1–L6 language | Y |
| RT-018 | HIGH | UNSUPPORTED | `PRD.md` §12.3; `SRS.md` §3.3; `ADR-0004`; `PRD-AC-005` | Dependencies install from registries; the bundle contains lockfiles, not packages; export still needs npm/PyPI and LFS/submodule origins | "Provider-neutral" and "self-sufficient" are overstated; a registry deletion defeats the restore | Record hermetic vs network install; add mirror/offline option; correct the export claim | G |
| RT-019 | MEDIUM | PARTIALLY CONFIRMED | `SCHEMA-REGISTRY.md` §3; `PRD.md` §12.4; `ARCHITECTURE.md` §5 | The artifact is a build/verification record, titled "restore receipt" | Mislabels the evidence and inflates expectation | Rename to "attested rebuild record" | N |
| RT-020 | HIGH | CONFIRMED | `SCHEMA-REGISTRY.md` §2/§3; `PRD.md` §12 | No field records snapshot completeness | A partial snapshot can produce a green result with no disclosure | Add `completeness` to bundle and record (ADR-0014) | Y |
| RT-021 | MEDIUM | CONFIRMED | `THREAT-MODEL.md` | A malicious repo that passes checks produces a valid PASS; not listed as a reputational risk | Receipt misused as a safety signal | Document "PASS ≠ safe"; add to limitations enum | N |
| RT-022 | MEDIUM | FALSE | `PRD.md` NFR-010; `SRS.md` §5; `TEST-STRATEGY.md` §4 | Receipts contain timestamps/durations; installs touch the network; "same snapshot + same image ⇒ same receipt" cannot hold | An untestable NFR; a determinism test that will always fail | Restate as "same check outcomes, timing excluded" | N |

## C. State capture

| ID | Sev | Status | Affected documents | Evidence | Impact | Recommended resolution | Blocks |
|---|---|---|---|---|---|---|---|
| RT-023 | HIGH | CONFIRMED | `PRD.md` §12.2; `SRS.md` §3.2 | LFS objects are outside the bundle (pointers only); `.git/lfs/objects` not addressed | Restore silently lacks assets; build/run may fail or fetch from the origin | Fetch and include, or mark `degraded` | Y |
| RT-024 | HIGH | FALSE | `PRD.md` §14.2 | Claims private submodules are "bundled if credentials are available"; a bundle cannot contain another repository's objects | Restore depends on network and third-party availability | Recursive submodule bundling or explicit `degraded` | Y |
| RT-025 | MEDIUM | CONFIRMED | `PRD.md` §14; manifest schema | No `require_artifacts` concept; ignored generated artifacts are excluded silently | Builds fail on restore for legitimate projects | Add `require_artifacts[]` globs with counts | N |
| RT-026 | MEDIUM | CONFIRMED | `SRS.md` §3.2 | `git bundle create` fails on shallow clones and empty repos; no error path | Common CI failure; unhelpful error | Detect and explain; offer `--unshallow` | N |
| RT-027 | HIGH | CONFIRMED | `PRD.md`; `SRS.md`; `STATE-MACHINES.md`; `WIREFRAMES.md` | No completeness reporting anywhere in the flow | Silent partial success — the exact failure the product exists to prevent | Adopt `04` §3.3 | Y |
| RT-028 | CRITICAL | CONFIRMED | `user-research/01` H1; `PRD-US-006`; `ai/*`; `FINAL-STRATEGIC-DECISION.md` §13 | Agent work is uncommitted; the mechanism cannot capture it | The growth thesis is unserviceable by the design | Remove from MVP; implement working-tree capture first | Y |
| RT-029 | HIGH | CONFIRMED | `PRD.md` NFR-007; `THREAT-MODEL.md` I1 | Capturing uncommitted files increases secret exposure; scanning is heuristic | "Zero secret incidents" becomes unachievable as stated | Explicit opt-in; best-effort disclosure; rotate-on-detect guidance | Y |
| RT-030 | MEDIUM | PARTIALLY CONFIRMED | `PRD-AC-005`; `SRS.md` §3.5 | "No network access" is satisfiable only for Permahub, not for registries/LFS | Acceptance test weaker than it reads; marketing inherits the overclaim | Rewrite the criterion precisely | N |
| RT-031 | LOW | CONFIRMED | `SRS.md` §3.2 | `.git/config` filters/hooks not captured | Restore may behave differently (LFS smudge, custom hooks) | Capture sanitised config; note in RESTORE.md | N |

## D. Receipt trust

| ID | Sev | Status | Affected documents | Evidence | Impact | Recommended resolution | Blocks |
|---|---|---|---|---|---|---|---|
| RT-004 | CRITICAL | CONFIRMED | `PRD.md` §17.2; `SRS.md` §7; `ADR-0006`; `ADR-0009`; `THREAT-MODEL.md` S2 | PRD states both "private key never leaves the customer environment" and "managed signing uses per-workspace keys in a KMS" | No defined trust root; every trust claim is unfalsifiable | Choose one primary model; declare `trust_model` (ADR-0010) | Y |
| RT-032 | CRITICAL | CONFIRMED | `PRD.md` §12.3/§17.2; `SRS.md` §3.3 | Customer-held key + customer-run code = the customer can mint any PASS | Receipts cannot be used as evidence against their producer | Add `trust_model: self`; forbid third-party reliance claims | Y |
| RT-033 | CRITICAL | CONFIRMED | `ARCHITECTURE.md` §5; `ADR-0003`; `SRS.md` §3.3 | The control plane never observes the run; it receives a body and signs it | A notary that notarises unchecked claims | Bind to CI OIDC or record the run reference independently | G |
| RT-034 | HIGH | CONFIRMED | `DATA-MODEL.md` §2.9; `SCHEMA-REGISTRY.md` §3 | `external_run_url` is DB-only and absent from the receipt schema | A verifier cannot cross-check the run | Add `ci_binding` to the record (v2) | G |
| RT-035 | HIGH | CONFIRMED | `PRD.md` §14.10; `SRS.md` §3.7 | No nonce, no `claim_scope`, no freshness mechanism | Old PASS presented as current | Add nonce + claim scope; verifier reports age | G |
| RT-036 | HIGH | CONFIRMED | receipt schema; `THREAT-MODEL.md` | Timestamps are self-asserted with no trusted time source and no label | Timeline claims are unverifiable | Label as self-asserted, or bind to a log/TSA | N |
| RT-037 | HIGH | CONFIRMED | `ADR-0006`; `ADR-0009`; `DATA-MODEL.md`; `ENGINEERING-BACKLOG.md` PB-095/PB-074 | No key-history table, no revocation format, discovery is P2/1 day with no schema | Compromise cannot be handled; verifiers cannot find keys | Publish key history + revocation schema before any external claim | G |
| RT-038 | HIGH | CONFIRMED | `DATA-MODEL.md` §2.11 | `body jsonb` is re-canonicalised for verification; `jsonb` normalises numbers | Valid signatures can fail verification | Store exact canonical bytes | Y |
| RT-039 | MEDIUM | CONFIRMED | receipt schema | `issuer: "customer"` has no identity binding | Cannot tell which customer; impersonation | Add `issuer_identity` | N |
| RT-040 | LOW | CONFIRMED | receipt schema | `workspace_id`/`project_id` inside the signed, publicly shareable body | Tenant identifier disclosure | Replace with opaque hashes in public copies | N |
| RT-041 | LOW | CONFIRMED | `SCHEMA-REGISTRY.md` §5 | The vector uses `sha256:cdcd…` as an image digest and `prj_test`/`ws_test` | Determinism/pinning claim not exercised by the vector | Add a second vector with a real pinned digest | N |
| RT-042 | MEDIUM | CONFIRMED | `THREAT-MODEL.md` §2–§3 | No abuse case for "PASS presented as security assurance" | Brand risk | Add abuse case + copy prohibition | N |

## E. Specification consistency

| ID | Sev | Status | Affected documents | Evidence | Impact | Recommended resolution | Blocks |
|---|---|---|---|---|---|---|---|
| RT-043 | CRITICAL | CONFIRMED | `SCHEMA-REGISTRY.md` §2; `STATE-MACHINES.md` §1; `DATA-MODEL.md` §2.7; `SRS.md` §3.2 | `bundle.json` (digested) includes `snapshot_id` (ULID) and `created_at`; therefore identical inputs never produce the same digest | Dedupe, idempotency, immutability and "content identity" all fail | Split `content_digest` from capture metadata (ADR-0014) | Y |
| RT-044 | CRITICAL | CONFIRMED | `STATE-MACHINES.md` §2; `DATA-MODEL.md` §2.9; `ADR-0003`; `ARCHITECTURE.md` §5 | Queue/runner/heartbeat/timeout states assume a runner fleet that ADR-0003 removed | Unimplementable states; scheduler and alerts have no data | ADR-0013: dispatched → observed | Y |
| RT-010 | HIGH | CONFIRMED | `PRD-AC-001`; `SRS.md` §3.1/§3.3; manifest schema | AC requires no manual edits; verification requires ≥1 smoke check; `init` never detects one | The primary acceptance test cannot pass | Change AC to require one user-entered check | Y |
| RT-045 | HIGH | CONFIRMED | `PRD.md` §9/§13; `TEST-STRATEGY.md` §2/§8 | 12 requirements have no AC; 5 security suites have no requirement | Traceability is not auditable; "done" is undefined | Generate the missing ACs; map suites to requirements | G |
| RT-046 | HIGH | CONFIRMED | `PRD-AC-012`; `SRS.md` §3.9; `DATA-MODEL.md` §5 | Metadata deleted in ≤24 h (SRS) vs retained 30 days (data model) | A published deletion promise that contradicts the schema | Pick one; align AC, SRS and DDL | G |
| RT-047 | HIGH | CONFIRMED | `ADR-0009`; `package.json`; `LICENSE` | ADR commits to Apache-2.0/MIT verifier; repo is AGPL-3.0-only | The open-verifier strategy is defeated by its own licence | ADR-0011: permissive verifier, DCO, no CLA | G |
| RT-048 | HIGH | CONFIRMED | `PRD.md` NFR-006; `ADR-0006`; `SRS.md` §7.3 | Client-side encryption changes object digests; what `snapshot_digest` refers to under encryption is undefined | Receipts and bundles become unlinkable | Define digest semantics for encrypted bundles | Y |
| RT-049 | MEDIUM | CONFIRMED | `DATA-MODEL.md` §2.12; `PRD.md` §19 | `receipt_verifications` cannot be written by an offline verifier; the "≥50 external verifications" metric is unmeasurable | Dead table and an unmeasurable goal | Remove table; replace metric with "receipts shared externally" | N |
| RT-050 | MEDIUM | CONFIRMED | `SCHEMA-REGISTRY.md` §1/§6; `ENGINEERING-BACKLOG.md`; `TEST-STRATEGY.md` §11 | `schemas/` does not exist; Rust parity is required but has no work item; `RESTORE.md` format unspecified | Requirements without implementation paths | Add stories or drop the requirements | N |
| RT-051 | MEDIUM | CONFIRMED | `DATA-MODEL.md` §2.7; bundle schema | `source_commit char(40)` and `^[0-9a-f]{40}$` exclude SHA-256 Git repos | Future incompatibility; silent failure on modern repos | Accept 40 or 64 hex; store algorithm | N |
| RT-052 | MEDIUM | CONFIRMED | `DATA-MODEL.md` §1/§2.7; `STATE-MACHINES.md` §1 | `project_environments` is in the ERD but has no table; `verifying` state missing from the enum | Implementation ambiguity | Add table; align enums | N |
| RT-053 | MEDIUM | PARTIALLY CONFIRMED | `ADR-0006` rationale; repository | "already implemented and tested in this repository" is true for `canonicalize()` and the envelope signer, false for receipts (`schemas/` absent, no receipt code) | Overstates readiness | Correct the rationale; the decision stands | N |
| RT-054 | LOW | CONFIRMED | `PRD-FR-013`; `SRS.md` §4.1; error schema | 6 vs 8 exit codes; `E-AUTH` vs `E_AUTH`; `E_UNSUPPORTED_STACK` absent from the enum | Integration bugs | Single taxonomy in the registry | N |
| RT-055 | LOW | CONFIRMED | `PRD.md` §23 Q-001/Q-003/Q-006 vs §1, `ADR-0003`, `PRICING-STRATEGY.md` | Open questions contradict decided documents | Confuses readers about what is settled | Close the questions | N |

## F. Business model

| ID | Sev | Status | Affected documents | Evidence | Impact | Recommended resolution | Blocks |
|---|---|---|---|---|---|---|---|
| RT-056 | HIGH | CONFIRMED | `UNIT-ECONOMICS.md`; `COST-MODEL.md` §2 | GM 91% assumes $1.50 support/account; a build-failure product generates 0.4–0.8 tickets/account/mo at $15 loaded | Real GM ~71–82%; the investor metric is wrong | Restate at 78–82%; model support explicitly | G |
| RT-057 | CRITICAL | UNSUPPORTED | `UNIT-ECONOMICS.md` §1; `PRD.md` §19 | 1.5%/mo churn has no cited benchmark; SMB dev tools run 3–7%; the doc's own table fails at 6% | LTV:CAC and break-even are optimistic; renewal cliff likely | Model 4% base / 8% stress; add E9 | G |
| RT-058 | HIGH | CONFIRMED | `UNIT-ECONOMICS.md` §2 | LTV:CAC 24–27× is presented as healthy; such ratios indicate an unrealistic churn input | Misleads capital allocation | Treat >10× as a signal to re-examine churn, not a win | G |
| RT-059 | MEDIUM | CONFIRMED | `PRICING-STRATEGY.md` §4; `05-business-model.md` §6 | Per-project units undefined for monorepos/environments; 60-project agency pays $519 vs $75 competitor | Nickel-and-dime churn; predictable support load | Org-based pricing with a generous cap | G |
| RT-060 | MEDIUM | CONFIRMED | `PRD.md` §20; `05-business-model.md` §2 | $1,500/mo enterprise tier requires SSO, DPA, pen test, SLA, self-hosting | Below cost-to-serve; anchors the product cheap | Defer or price ≥$40k/yr | N |
| RT-061 | LOW | CONFIRMED | `05-business-model.md` §3 vs `COST-MODEL.md` §4 | Verification compute $0.40–1.50 vs $0.001 per run | 3-orders-of-magnitude discrepancy in the same model | Reconcile | N |
| RT-062 | MEDIUM | CONFIRMED | `PRD.md` §19 | North Star "verified in last 30 days" falls when customers disengage; it incentivises more nudging | Optimises for the behaviour that drives churn | Replace with "receipt referenced externally" | G |
| RT-063 | LOW | CONFIRMED | `PRICING-STRATEGY.md` §5 vs `COST-MODEL.md` §4 | Free tier caps verification at 5/mo while the docs argue metering is a bad incentive | Inconsistent incentive logic | Remove the cap; limit history instead | N |
| RT-064 | MEDIUM | CONFIRMED | `FINAL-STRATEGIC-DECISION.md`; `05-business-model.md` §5 | "Capital-efficient / near-zero capex" alongside ~$300–450k cumulative burn to break-even | Sets the wrong funding expectation | State the funding requirement honestly | N |

## G. Positive findings (recorded for traceability)

| ID | Sev | Status | Subject | Evidence |
|---|---|---|---|---|
| RT-006 | — | CONFIRMED | Receipt v1 test vector | Independently executed: SHA-256 of the canonical body = `ff9bb8f2…32d8`; public key derives from seed `11…11`; signature verifies over the exact bytes; Ed25519 reproduces deterministically |
| RT-066 | — | CONFIRMED | JCS-compatible canonicaliser | `packages/shared/src/index.ts:79` sorts keys by UTF-16 and emits ECMAScript numbers |
| RT-067 | — | CONFIRMED | Local key hygiene | `packages/cli/src/keys.ts`: 0600 enforcement, `O_NOFOLLOW`, symlink refusal, keypair consistency check |
| RT-068 | — | CONFIRMED | Verification-in-CI architecture (ADR-0003) | Removes the need to build and secure a multi-tenant execution platform; correct for a two-person team |
| RT-069 | — | CONFIRMED | No-LLM-in-critical-path (ADR-0007) | Correct and unusually disciplined; preserves evidentiary value |
| RT-070 | — | CONFIRMED | GitLab instance-backup exclusions | GitLab docs list Redis/Sidekiq, object storage, `/etc/gitlab`, hooks and TLS keys as **not** included |
| RT-071 | — | CONFIRMED | GitHub Actions retention default | Default 90 days; configurable 1–90 (public) and 1–400 (private) |

---

## Register summary

| Severity | Count | Blocking `Y` (before code) | Blocking `G` (before paid plan / public claim) | Blocking `N` |
|---|---:|---:|---:|---:|
| CRITICAL | 12 | 10 | 2 | 0 |
| HIGH | 25 | 14 | 10 | 1 |
| MEDIUM | 19 | 0 | 2 | 17 |
| LOW | 7 | 0 | 0 | 7 |
| Positive (recorded) | 7 | — | — | — |
| **Total** | **63 findings + 7 positives** | **24** | **14** | **25** |

**The five issues to fix first, in order:** RT-043 (digest determinism), RT-044 (run model), RT-003/RT-028 (capture and the agent thesis), RT-004/RT-032/RT-033 (trust model), RT-001/RT-002/RT-005 (claims). Four of the five are **documentation and schema decisions**, not engineering — they cost days, not months, and they prevent the two most expensive failure modes: building on a non-deterministic identity, and shipping a claim the artifact cannot support.
