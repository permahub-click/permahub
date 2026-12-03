# 06 — Specification Consistency Audit

**Subject:** cross-document contradictions across PRD, SRS, domain model, data model, JSON schemas, architecture, ADRs, AI framework, UX flows, backlog and test strategy.

**Method:** every functional and non-functional requirement traced forward to schema → data model → backlog → test → acceptance criterion, and every downstream artefact traced back. Where two documents disagree, both are quoted.

**Summary:** 34 material inconsistencies, 3 of them blocking. The package is not internally coherent enough to hand to an engineer without adjudication.

---

## 1. Blocking inconsistencies

### 1.1 The snapshot digest is not deterministic, which breaks dedupe, idempotency and immutability

| Document | Statement |
|---|---|
| `SCHEMA-REGISTRY.md` §2 | `bundle_digest = sha256(JCS(bundle_document_without_bundle_digest))` |
| `SCHEMA-REGISTRY.md` §2 (required fields) | `bundle.json` **must** contain `snapshot_id` (a ULID) and `created_at` (a timestamp) |
| `STATE-MACHINES.md` §1 | "A re-snapshot with identical inputs produces the same digest (dedupe)" |
| `DATA-MODEL.md` §2.7 | `UNIQUE (workspace_id, digest)` — dedupe depends on the digest being stable |
| `SRS.md` §3.2 | `snapshot_digest = SHA-256(canonical bundle.json)`; registration is "idempotent by digest" |

**Contradiction:** the digest covers a document that includes a fresh ULID and a fresh timestamp. **Two identical inputs at two different times produce two different digests.** Dedupe never fires; idempotency keys collide with different digests; the storage layer accumulates duplicate bundles; and the claim that "the digest is content identity" is false.

**Resolution (required before any schema freeze):** separate **content identity** from **capture metadata**. Compute `content_digest` over the immutable content set only (object hashes + manifest hash + source tree/commit); keep `snapshot_id`, `created_at`, `captured_by` outside the digested document. Receipts bind `content_digest`. Migration: schema v2, or define v1's digest as `content_digest` and move metadata out of the hashed body.

### 1.2 The verification state machine models a workflow that does not exist

| Document | Statement |
|---|---|
| `ADR-0003` (Accepted) | Verification executes in the **customer's CI** |
| `STATE-MACHINES.md` §2 | `queued → running: runner claims`; `queued → running` guard is "**runner capacity** + valid token"; `running → timed_out` on elapsed budget; "runner lost (no heartbeat 90 s)" |
| `DATA-MODEL.md` §2.9 | `verification_runs.status in ('queued','running','passed','failed','timed_out','cancelled')` with `started_at`/`finished_at` |
| `ARCHITECTURE.md` §5 | CLI posts the receipt **after** verification completes |

**Contradiction:** with CI-executed verification, there is no worker queue, no runner to claim a job, no capacity to check, and no heartbeat. The control plane *dispatches* a `workflow_dispatch` and later receives a receipt. It cannot know a run started, cannot time it out, and cannot detect a lost runner. The state machine describes the hosted-runner architecture that ADR-0003 explicitly rejects.

**Consequence:** `timed_out`, `cancelled`, and the 90-second heartbeat rule are unimplementable as specified; the scheduler's "missed run detection" (PRD-FR-009) has no run to detect. Every subsequent requirement that references run state (`AC-008`, alerts, drift, "stale" status) inherits the gap.

**Resolution:** replace with a dispatch/observation model — `dispatched → (observed_receipt | missed | dispatch_failed)`, driven by CI callbacks (job started/completed webhooks) or by the receipt's own upload. Timeouts become *CI-side* (the workflow's own `timeout-minutes`), asserted in the receipt, not enforced by Permahub.

### 1.3 The MVP boundary is defined four different ways

| Feature | `PRD.md` | `FEATURE-MATRIX.md` | `ROADMAP.md` | `IMPLEMENTATION-PLAN.md` |
|---|---|---|---|---|
| Scheduled verification (FR-009) | **P0**, §1 "MVP scope…" | P0 / **V1** | **V1 private beta** | **M3** (explicitly "out of slice") |
| Export (FR-012) | **P0**, US-005 | P0 / **V1** | **V1** | M2 (in scope) |
| Billing (FR-018) | §1 "**no billing beyond plan checks**" | P1 / V1 | **V1** | **M3.3** "Billing (merchant of record)" |
| Web console | §1 "minimal web view"; §20 alpha | P1 / V1 | **V1** | M3.1 |
| MCP (FR-014) | P1; §20 public beta | P1 / V1 | **V1** | **M4.2** (GA) |
| Managed storage | §1 "one storage backend plus BYO" | P1 / V1 | GA | M4.1 |
| Client-side encryption | **NFR-006** (no release) | P1 / **V1.5** | V1.5 | not scheduled |

`FEATURE-MATRIX.md` §"MVP cut line" then says the MVP ships "items 1–9, 11–15, 23–24" — where **item 9 is scheduled verification** and **item 12 is export**, both marked V1 in the same table. The cut line contradicts its own table.

**Consequence:** no one can say what "MVP" means. The implementation plan's vertical slice is the only defensible definition, and three other documents override it.

---

## 2. Requirement-level conflicts

| # | Conflict | Documents | Resolution |
|---|---|---|---|
| 1 | **AC-001 unsatisfiable by default.** AC-001 requires `init`+`snapshot`+`verify` to yield PASS in <15 min "with no manual edits". The verifier requires ≥1 smoke check or `allow_no_smoke: true` (SRS §3.3), but `init` never detects smoke commands (SRS §3.1 detects build/test only), and `allow_no_smoke` defaults to `false` (schema). | PRD §13 AC-001; SRS §3.1/§3.3; manifest schema | Either `init` must synthesise a smoke check, or AC-001 must require one manual edit. The former risks a fake check (`curl localhost` on nothing). **Recommend: AC-001 requires the user to enter one smoke command; change the AC.** |
| 2 | **PASS reachable with no behavioural check.** `smoke` is not in the schema's `required` list; `checks.minItems = 1`; an integrity-only check list satisfies the PASS invariant. | Receipt schema §3 invariants; PRD §12.3 | Add `minItems` per kind and a `PARTIAL` result; see `03` §3 |
| 3 | **Exit-code taxonomy diverges.** PRD lists 6 codes (0,2,3,4,5,6); SRS lists 8 (adds 7 quota, 8 unsupported). | PRD-FR-013; SRS §4.1 | One list, in the schema registry, referenced by both |
| 4 | **Error-code naming diverges.** PRD uses `E-AUTH`, `E-SCHEMA`…; SRS/schema use `E_AUTH`, `E_SCHEMA`, `E_UNSUPPORTED_STACK` (not an enum member). | PRD §15; SRS §3.1; error schema | Hyphen vs underscore, and `E_UNSUPPORTED_STACK` is absent from the `E_UNSUPPORTED` enum |
| 5 | **Audit records "IP" vs `ip_hash`.** | PRD-FR-017; DATA-MODEL §2.15 | Keep the hash; correct the PRD (privacy improvement) |
| 6 | **Receipt retention: 12 vs 24 months for Agency.** | PRD-FR-019 ("12 months team/agency"); PRICING-STRATEGY ("Agency 24 months"); SRS §3.9 | Pick one; pricing is the customer-facing promise |
| 7 | **Free tier includes verification?** | PRICING-STRATEGY (5 manual/month); PRD-Q-006 (open question) | An open question cannot coexist with a published price sheet |
| 8 | **Which stacks first?** | PRD-Q-001 (open); PRD §1 and FINAL §11 (decided: Node/Bun + Python) | Close the question |
| 9 | **Is CI-executed verification acceptable?** | PRD-Q-003 (open); ADR-0003 (Accepted) | An accepted ADR cannot be an open product question |
| 10 | **Agent tokens are "read-only by default" but are exposed `verify.run` and `snapshot.create`.** | PRD §17.5; SRS §4.4; AI framework §5 | Define "read-only" as receipt/metadata read; scope mutation explicitly and label it non-default |
| 11 | **`project_environments` appears in the ER diagram with no table definition.** | DATA-MODEL §1 vs §2 | Add the table or remove the entity |
| 12 | **Snapshot state machine has `verifying`; the DB enum does not.** | STATE-MACHINES §1 vs DATA-MODEL §2.7 (`started, uploading, complete, failed`) | Add the state or remove it |
| 13 | **`verification_runs` stores both `status ∈ (passed, failed)` and `result ∈ (pass, fail)`.** | DATA-MODEL §2.9 | Redundant; one must go |
| 14 | **Metadata deletion: 24 hours vs 30 days.** | PRD-AC-012 / SRS §3.9 ("hard-delete metadata ≤24 h"); DATA-MODEL §5 ("Snapshots (metadata): life of project + 30 days") | Direct conflict on a legal/compliance-facing promise |
| 15 | **`receipt_verifications` can never be populated by the default (offline) verifier.** | DATA-MODEL §2.12; SRS §3.7 ("offline; no network call") | Table is dead by design; PRD §19 metric "receipts verified externally ≥50" is **unmeasurable** |
| 16 | **`source_commit` is `char(40)` SHA-1 only.** | DATA-MODEL §2.7; bundle schema (`^[0-9a-f]{40}$`) | SHA-256 Git repositories (git ≥2.29) produce 64-hex; pattern and column must accept both |
| 17 | **`objects[]` vs `source.bundle_object` overlap.** Bundle schema requires ≥1 file object *and* a git bundle; the relationship between the two content sets is undefined, as is which one the digest covers. | SCHEMA-REGISTRY §2; SRS §3.2 step 6 | Define: git mode → one bundle object + zero file objects; tar mode → N file objects |
| 18 | **`NFR-004` "3 copies across ≥2 locations" vs single-region MVP.** | PRD-NFR-004; ARCHITECTURE §6 (single region US); COST-MODEL | Restate as an SLO only when managed storage exists; MVP is BYO and customer-owned |
| 19 | **`NFR-010` determinism is false as written** ("same snapshot + same image ⇒ same receipt"), because receipts contain timestamps and durations, and dependency installs touch the network. | PRD-NFR-010; SRS §5; TEST-STRATEGY §6 | Restate: "same inputs and image ⇒ same **check outcomes**", excluding timing and network variance |
| 20 | **The verifier licence conflicts with the repo licence.** ADR-0009 commits to "Apache-2.0/MIT" for the open verifier; the repository is `AGPL-3.0-only`. | ADR-0009; `package.json`/`LICENSE` | Decide before publishing the verifier; AGPL on a CLI is a meaningful adoption barrier and cannot be relicensed without contributor consent |
| 21 | **All seven schemas are "proposed" files that do not exist.** | SCHEMA-REGISTRY table; `ls schemas` → not found | Create `schemas/` or mark them inline-only; the registry currently reads as if they exist |
| 22 | **Rust parity is required but has no work item.** SCHEMA-REGISTRY §6 rule 2 makes Rust vector parity a compatibility condition; TEST-STRATEGY §11 says it is unimplemented; no backlog story exists. | three documents | Add `PB-0xx` or drop the requirement |
| 23 | **`ADR-0006` claims the scheme is "already implemented and tested in this repository".** True for `canonicalize()` and the envelope signer; **false for receipts** — there is no receipt code, no `schemas/`, and no verify path. | ADR-0006 rationale; repository | Correct the ADR's rationale (the rest of the decision stands) |
| 24 | **`ADR-0005` is "Proposed" but `DATA-MODEL` §7 implements its outcome.** | ADR-0005 status; DATA-MODEL §7; DOMAIN §2.3 | Accept it or revert the data model text |
| 25 | **Privacy telemetry vs offline verification.** `receipt_verified_externally` is a telemetry event, but offline verification makes no network call. | PRD §18; SRS §3.7 | Rename the metric to "receipts shared externally" (measurable) or instrument a verifier ping (opt-in) |
| 26 | **`RESTORE.md` and the export script are not specified as schemas.** FR-012 requires a portable archive "that restores with only standard tools", but the restore script is only mentioned in backlog prose. | PRD-FR-012; SRS §3.5; PB-034 | Specify the archive layout and the script's exact behaviour, or the acceptance test cannot be written |
| 27 | **AC-008's "alert within 5 minutes" is incompatible with the scheduler's own backoff** (3 retries, exponential) in SRS §3.6. | PRD-AC-008; SRS §3.6 | Define the alert latency separately for dispatch failure vs verification failure |
| 28 | **Permissions: Viewer may Export but not Snapshot.** Export produces a full copy of the repository; Snapshot re-reads it. The privilege ordering is inverted from a data-exposure standpoint. | PRD §16 | Either both or neither; state the rationale (export is a read) explicitly |
| 29 | **`allow_no_smoke` exists in the manifest schema but is absent from PRD §12.1's manifest field list.** | SCHEMA-REGISTRY §1; PRD §12.1 | Reconcile the field inventory with the schema |
| 30 | **`region` is in `workspaces` and `storage_bindings` but no requirement defines residency behaviour** until NFR-015 (GA). | DATA-MODEL §2.2; PRD-NFR-015 | Either implement or mark the column reserved |

---

## 3. Traceability gaps

### 3.1 Requirements with no acceptance criterion

| Requirement | Missing |
|---|---|
| FR-016 (roles) | no AC; TEST-STRATEGY §2 mentions authz tests but no PRD AC |
| FR-017 (audit log) | no AC |
| FR-018 (entitlements) | no AC |
| FR-019 (receipt retention) | no AC |
| FR-020 (alerts) | AC-008 partially covers (failure alert) but not recovery/drift alerts |
| FR-023 (support status badges) | AC-011 covers the display, not the "refuse to claim verification" behaviour |
| NFR-001 (snapshot ≤60 s / 500 MB) | benchmark defined in TEST-STRATEGY §7, no AC |
| NFR-002 (verify ≤8 min) | same |
| NFR-003 (99.9%) | no AC, no SLA test |
| NFR-011 (WCAG 2.1 AA) | no AC; audit only "before GA" |
| NFR-013 (≤$0.50/verification) | no AC, no measurement plan |
| NFR-015 (data residency) | no AC |

### 3.2 Tests without requirements

TEST-STRATEGY §2 requires "RLS bypass attempt", "archive bomb", "symlink escape", "prompt-injection suite (30 fixtures)" and "fuzzing of receipt parsing". None has a PRD requirement or AC. They are good tests; they are unimplementable as acceptance criteria because nothing defines the expected behaviour.

### 3.3 Acceptance criteria that cannot be verified as written

| AC | Problem |
|---|---|
| AC-001 | Contradicts the smoke-check requirement (§2 #1) |
| AC-002 | "Deleting a random object… causes verification to fail with `integrity`" — but if the object is unreferenced by the snapshot, deletion is a no-op. Needs "an object referenced by `bundle.json`" |
| AC-005 | "no network access" is unachievable/untrue: registries and LFS/submodules require network (`04` §5) |
| AC-008 | 5-minute alert vs scheduler backoff (§2 #27) |
| AC-012 | 24 h vs 30 d metadata conflict (§2 #14) |
| AC-010 | "Agent token cannot trigger restore or delete" — but no `restore` endpoint exists to test; the CLI restores locally with a user token. The AC tests a capability that was never designed |

### 3.4 The test baseline does not exist

`TEST-STRATEGY.md` §11 admits: "No automated tests exist for the new product… The existing repo's Worker integration tests cannot run offline… 2 CLI tests fail under Bun's `homedir()` behaviour." The release plan's gate ("no release on failing trust-surface tests") is therefore unmeasurable at the start. **This is honest and good** — but it means the 12-week plan's M1 gate ("PRD-AC-001..004/006") cannot be evaluated without first building the harness, which is not in the 96 P0 days.

---

## 4. Architecture and ADR consistency

| Issue | Detail |
|---|---|
| **ADR-0003 vs scheduler** | ADR-0003 removed the runner fleet, but the scheduler, state machine, timeouts, and "missed run" detection all assume it (§1.2) |
| **ADR-0004 vs MVP** | BYO default is decided; managed storage is in the MVP scope statement in PRD §1 ("one storage backend plus BYO") and out of the slice in IMPLEMENTATION-PLAN. Managed storage's encryption contract (SRS §7.2) has no implementation story in P0 |
| **ADR-0006 vs PRD-NFR-006** | ADR-0006 freezes v1; PRD-NFR-006 requires optional client-side encryption (age) in V1.5. Encrypting a bundle changes the object digests, so `snapshot_digest` semantics under encryption are undefined. **This is a genuine design hole:** what does the receipt's `snapshot_digest` refer to — ciphertext or plaintext? |
| **ADR-0008 vs roadmap** | Arweave anchor is "Accepted" but no roadmap item, no cost line beyond a footnote, no schema, no verification procedure |
| **ADR-0009 vs licence** | See §2 #20 |
| **ADR-0007 vs AI docs** | Consistent and good; no conflict found |
| **Modular monolith vs `bundle_objects`** | ADR-0005 is unresolved; DATA-MODEL assumes the resolved state |

---

## 5. UX/flow consistency

| Flow | Conflict |
|---|---|
| F3 (first verification) | Success screen shows "PASS" with "limitations"; the copy rule says never say "all good" if a check was skipped — but the badge is green regardless (`03` §1.7) |
| F5 (real recovery) | "default latest PASS" — but a PASS does not imply the app runs, and the flow promises "get a working project back, fast". This is the single most dangerous UX string in the package |
| F6 (handover export) | "recipient needs no account" — true, but requires network to registries and the Permahub CLI (`04` §5) |
| F9 (billing) | Billing is out of MVP in PRD §1 but a flow exists and M3.3 implements it |
| F10 (key rotation) | "old receipts remain verifiable; key history published" — neither the history nor the publication exists |
| F11 (deletion) | "Restore within 24 h (soft delete)" vs managed bundles deleted within 30 days — two different windows presented as one |

---

## 6. Findings

| ID | Finding | Status | Severity |
|---|---|---|---|
| RT-043 | Snapshot digest includes ULID + timestamp → dedupe/idempotency broken | CONFIRMED (schema vs. state machine) | **CRITICAL** |
| RT-044 | Verification state machine models a runner queue that ADR-0003 removed | CONFIRMED | **CRITICAL** |
| RT-009 | MVP boundary defined four incompatible ways | CONFIRMED | HIGH |
| RT-010 | AC-001 unsatisfiable without an undocumented manual edit | CONFIRMED | HIGH |
| RT-045 | 12 requirements have no AC; 5 test suites have no requirement | CONFIRMED | HIGH |
| RT-046 | Metadata retention: 24 h vs 30 d | CONFIRMED | HIGH |
| RT-047 | Receipt licence (Apache/MIT) conflicts with repo AGPL | CONFIRMED | HIGH |
| RT-048 | Encryption vs `snapshot_digest` semantics undefined | CONFIRMED | HIGH |
| RT-049 | `receipt_verifications` table and "externally verified ≥50" metric unmeasurable offline | CONFIRMED | MEDIUM |
| RT-050 | Schemas, Rust parity, `RESTORE.md` format: specified, not implemented, no work items | CONFIRMED | MEDIUM |
| RT-051 | SHA-1-only commit fields | CONFIRMED | MEDIUM |
| RT-052 | `project_environments` and `verifying` state missing from the data model | CONFIRMED | MEDIUM |
| RT-053 | ADR-0006 rationale overstates what is implemented | PARTIALLY CONFIRMED | MEDIUM |
| RT-054 | Error/exit-code taxonomy divergences | CONFIRMED | LOW |
| RT-055 | Open questions (Q-001/003/006) contradict decided documents | CONFIRMED | LOW |

**Resolution path:** close RT-043 and RT-044 before writing any code — they change the schema and the control-plane model. Then produce a single **MVP scope table** (one row per FR, one column per release) and delete every other scope statement. Then run a traceability pass generating ACs for the 12 orphan requirements.
