# 03 — Product Semantics Audit

**Purpose:** audit every load-bearing word in the package, define what Permahub can actually prove, and rewrite the overclaiming language.

**Why this matters more than the strategy:** the product's only durable asset is the credibility of its evidence artifact. A single term used loosely ("proof", "complete", "verified") converts a technical product into a liability the first time a customer repeats it to their client.

---

## 1. Term-by-term audit

### 1.1 "Complete buildable state"

**As used:** PRD §1 ("captures a project's complete buildable state"), §9 FR-003, US-002, `02-positioning.md` §3, GTM headline.

**What the design actually captures** (`SRS.md` §3.2, `PRD.md` §12.2): `git bundle create --all`, lockfiles, runtime version files, Dockerfile/compose, deploy config, CI config, migrations directory, env **names**, manifest.

**Status: `FALSE`** (`RT-002`). Five classes of state that determine buildability are excluded:

| Excluded state | Why it matters | Captured? |
|---|---|---|
| Untracked files | Generated code, local fixtures, un-committed migrations, new files an agent just wrote | **No** |
| Staged / unstaged modifications | The working state a developer or agent is actually in | **No** |
| Git LFS objects | Large assets, ML weights, design files; the bundle stores pointers only | **No** |
| Submodule contents | The bundle records a gitlink commit, not the submodule's objects | **No** |
| `.gitignore`d but required artifacts | Generated clients, vendored binaries, compiled protobuf, build outputs consumed at runtime | **No** |
| `.git` internals (config, hooks, attributes overrides, worktree/sparse state) | Custom build behaviour, LFS filters, credential helpers | **No** |

**Rewrite:** *"captures the committed state of a project plus its declared build recipe, dependency lockfiles and environment shape"* — and then, in the same breath, *"and reports exactly what it could not capture."* Never "complete".

---

### 1.2 "Software continuity"

**As used:** as the category name throughout (`01-strategic-options.md`, `02-positioning.md`, PRD title).

**Status: `PARTIALLY CONFIRMED` as a category label, `UNSUPPORTED` as a promise.** "Continuity" implies operating through disruption (business continuity, DR) — i.e. L6 in §3 below. The product delivers L1–L4. The gap between the word and the delivery is where every future trust incident will originate.

**Rewrite:** keep the *company* word if desired, but never attach it to a receipt. The receipt must be about a **rebuild**, not about continuity.

---

### 1.3 "Restore"

**As used:** `permahub restore <snapshot>` (FR-011), "restore it in a clean CI environment" (§12.3), "proves a project restores".

**Status: `PARTIALLY CONFIRMED`.** Two different actions share one word:
- **Source restore** — materialise the bundle's committed tree into a directory. This is real, tested, and roughly equivalent to `git clone` + checkout. It is *not* differentiated from GitProtect/Rewind.
- **Dependency + build restore** — install from lockfiles and run the build. This is the differentiator, and it is a *reconstruction*, not a "restore".

**Rewrite:** `restore` = source materialisation only. `rebuild` = source + dependencies + build. `verify` = rebuild + checks. The three must be separate commands, separate exit codes, and separate words in the receipt.

---

### 1.4 "Recovery"

**As used:** "proves recovery, not just storage" (`03-competitive-positioning.md` §2), "real incident recovery" as a primary use case (PRD §5), "Recovery assurance" in the investor variant.

**Status: `UNSUPPORTED`.** Recovery is an operational outcome: the service is serving traffic again, data is intact, RTO is met. The product captures **no database state** (explicitly out of scope, PRD §14.4), **no infrastructure state**, and **no runtime configuration**. It cannot observe production. Therefore it cannot verify recovery in any operational sense.

**Rewrite:** delete "recovery" from the value proposition. If used at all, use it only for "recovery *of the source tree and build*", and say so in the same sentence. The phrase "recovery assurance" must not appear on a receipt, a badge, or a public claim.

---

### 1.5 "Verification"

**As used:** "verify by execution that it restores" (PRD §1), `permahub verify`, "verification capability".

**Status: `PARTIALLY CONFIRMED`, and dangerously underspecified.** "Verification" without an object is meaningless. Verification *of what, against what criteria, in what environment, observed by whom?* The package never fixes the object. The result is that a buyer reads "verification" as "you checked my app works", while the system checks "three shell commands exited 0 in a container".

**Rewrite:** always bind the verb. *"Verified: the declared build command and N declared checks completed successfully in image I at time T from snapshot digest D."* Never a bare "verified".

---

### 1.6 "Proof" / "proves"

**As used:** "proves a project restores" (USP), "executed proof" (M-features), "the customer can prove it".

**Status: `FALSE`** (`RT-005`). A signature proves **authorship of a claim by a keyholder**, not the truth of the claim. The system's PASS means "commands exited 0 in an environment the operator controlled". It does not prove the environment was clean, that the bundle was the one claimed, or that the build is reproducible tomorrow.

**Rewrite:** replace "proves" with **"records"** or **"attests"**. *"Attests that the rebuild completed"* is defensible. *"Proves recovery"* is not, and is the sentence that will be quoted back in a dispute.

---

### 1.7 "PASS"

**As used:** receipt `result: "pass"`, the green "Verified" badge, "PASS only if integrity, build and all smoke checks pass" (PRD §12.3), "$8–10K MRR at 100 paying" gated on PASS rates.

**Status: `PARTIALLY CONFIRMED as a technical outcome; `FALSE` as a quality signal.**

Concrete problems in the current specification:
- The manifest schema makes `smoke` optional and `allow_no_smoke` defaults to `false`, but `smoke` has no `required` declaration — so a manifest can validate with `allow_no_smoke: true` and zero behavioural checks, and the scheme still emits **PASS**. Integrity + build alone can produce a green badge.
- Smoke checks are user-defined commands with a 512-character limit and no semantics. `smoke: [{id: "x", command: "true"}]` yields PASS.
- The receipt schema's invariant (`result == "pass" ⇒ every non-skipped check is "pass"`) is satisfied by `checks: [integrity]` alone if dependency/build checks are absent, because `checks.minItems` is 1 and no minimum *kind* coverage is enforced.
- "PASS" carries no information about whether the application started, served a request, or connected to a database.

**Rewrite:** `PASS` must become `checks_passed` with an explicit **coverage statement** on the receipt: which of L1–L5 executed, which were skipped and why, and how many behavioural checks ran. A receipt with zero behavioural checks must render as **`PARTIAL`**, not PASS. Consider retiring the word PASS entirely — it is doing marketing work that the schema cannot support.

---

### 1.8 "Signed receipt"

**As used:** the USP, the product's central artifact (ADR-0006, ADR-0009, SRS §7).

**Status: `PARTIALLY CONFIRMED` technically, `UNSUPPORTED` as trust.** The signature and canonicalization are real: the published test vector reproduces byte-for-byte and verifies under an independent Ed25519 implementation (verified by execution, see `01-strategic-red-team.md` §2). But:

- The signing key's custodian is unspecified and inconsistent (`PRD.md` §17.2 says keys never leave the customer environment *or* are KMS-held per workspace, in the same sentence).
- `issuer` is `"permahub" | "customer"` with no identity binding: a receipt does not identify *which* customer, and "permahub" cannot be true for a run Permahub never observed.
- There is no key history schema, no revocation format, no discovery mechanism, no freshness/nonce, and no transparency log.
- `workspace_id` is inside the signed body of a document designed to be shared publicly.

**Rewrite:** call it an **"attested rebuild record"** until key custody, issuer semantics, and independent CI binding are specified. A receipt with a self-asserted timestamp and a customer-held key is a *self-attestation*, and must be labelled as such on its face.

Full treatment: `05-receipt-trust-audit.md`.

---

## 2. The core semantic error

The package collapses three distinct claims into one word ("verified") and then markets the strongest:

| Claim | What it means | True today? |
|---|---|---|
| **C1 — Integrity** | The bytes I have are the bytes that were stored | Yes |
| **C2 — Execution** | Some process ran these commands and they exited 0 | Yes, if the runner is honest |
| **C3 — Outcome** | The software works, and will work when needed | **No** |

Every marketing sentence in the package asserts C3. Every technical mechanism delivers C1 and C2. The `limitations[]` array in the receipt schema — a genuinely good design decision — is the only place C3 is denied, and it is buried in a JSON field while the headline says "proves recovery".

**Rule to adopt:** no surface (README, landing page, badge, receipt, sales deck, investor memo) may assert a claim stronger than the weakest field the receipt actually contains.

---

## 3. Verification capability model (normative)

Six levels. Each has a definition, a guarantee class, and a release target. This replaces the package's undifferentiated "verification".

### L1 — Artifact integrity
**Definition:** every object and the bundle manifest hash-match the recorded digests; the bundle digest matches the receipt's `snapshot_digest`.
**Guarantee:** deterministic, absolute (given SHA-256).
**Evidence:** per-object SHA-256, bundle digest.
**MVP:** **Required — must gate everything else.**
**Can be guaranteed:** yes.

### L2 — Source restoration
**Definition:** the bundle materialises into a working tree whose committed content matches the recorded commit/tree.
**Guarantee:** deterministic for **committed** state; **silent about working-tree state** (see `04`).
**MVP:** **Required.**
**Can be guaranteed:** yes, for the committed subset only — and the receipt must say so.

### L3 — Dependency restoration
**Definition:** dependencies resolve and install from the lockfile in the verification environment.
**Guarantee:** **conditional**. Depends on registry availability, lockfile integrity, platform, and optional-dependency resolution. The bundle does **not** contain package tarballs.
**MVP:** **Required to attempt; must record whether it was hermetic (offline/mirrored) or network-dependent.**
**Can be guaranteed:** **no** — only "succeeded at time T against registry R". A "dependency restored from a mirror with `--offline`" flag is the honest upgrade path.

### L4 — Build verification
**Definition:** the declared build command completes with exit code 0 within the timeout, in a fingerprinted environment.
**Guarantee:** observed-once. **Not** reproducibility (that requires bit-identical outputs, which the product does not check).
**MVP:** **Required.**
**Can be guaranteed:** yes as an observation; **no** as reproducibility. The docs' NFR-010 ("same snapshot + same image ⇒ same receipt") is false as written (`RT-022`).

### L5 — Runtime / behavioural verification
**Definition:** declared checks exercise the built artifact — process starts, health endpoint answers, migrations apply, a contract test passes.
**Guarantee:** **only as strong as the user's checks.** Currently unspecified, optional, and trivially satisfiable.
**MVP:** **Required, but with a hard floor**: ≥1 non-trivial check, and a **coverage label** on the receipt. A trivial check must be detected (`command` in a denylist of no-ops) and downgrade the result to `PARTIAL`.
**Can be guaranteed:** **no** — it verifies the checks, not the application.

### L6 — Operational recovery
**Definition:** production service restored, data intact, RTO met, traffic served.
**Guarantee:** none. Requires database state, infrastructure state, DNS, secrets, and production observation — all explicitly out of scope.
**MVP:** **Out.**
**Future:** still out, unless the product becomes an infrastructure DR tool (a different company).
**Can be guaranteed:** **no. This must be stated on every receipt.**

### 3.1 Where each competitor sits (replaces the quadrant)

| Product | L1 | L2 | L3 | L4 | L5 | L6 |
|---|:--:|:--:|:--:|:--:|:--:|:--:|
| **Permahub target** | ✅ | ✅ | ⚠️ | ✅ | ⚠️ | ❌ |
| GitProtect | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| Rewind / Cloudback / BackupLABS | ✅ | ✅ | ❌ | ❌ | ❌ | ❌ |
| GitHub / GitLab native | ✅ | ✅ | ❌ | ⚠️ (CI builds, not restore-verified) | ❌ | ❌ |
| Veeam SureBackup | ✅ | ✅ (image) | n/a | n/a | ✅ (app tests) | ⚠️ |
| Veeam Recovery Orchestrator | ✅ | ✅ | n/a | n/a | ✅ | ✅ (infra) |
| AWS Resilience Hub / FIS | ⚠️ | ✅ | n/a | ⚠️ | ⚠️ | ✅ (workload) |
| Nix + Software Heritage | ✅ | ✅ | ✅ (hermetic) | ✅ | ❌ | ❌ |
| Sigstore / SLSA | ✅ | ⚠️ | ❌ | ⚠️ (provenance) | ❌ | ❌ |

**Reading:** Permahub's unique cell is **L3+L4 at project level with portable evidence**. It is one row, not a quadrant. Nix is the only other entrant at L3+L4, and it is free — but it requires the project to adopt Nix, which is precisely what makes it a complement rather than a competitor for existing projects.

**This table is the correct positioning asset.** It is honest, it is specific, and it makes the differentiation legible in ten seconds — which the quadrant never did.

---

## 4. What Permahub can and cannot prove

### 4.1 A receipt can support these statements
1. At time T, a process holding key K asserted: bundle digest D was fetched; all N object hashes matched; the source tree was materialised; the declared install command exited 0 (or failed); the declared build command exited 0 (or failed); the listed checks produced the listed results; the environment was E.
2. The record has not been altered since K signed it.
3. If K is a Permahub-held key and the run was posted by an authenticated CI identity bound to a specific repository, then **Permahub observed** a run it did not itself execute.
4. Anyone with the published schema and K's public key can check (1) and (2) offline, forever.

### 4.2 A receipt cannot support these statements
1. That the software works.
2. That the software will work tomorrow, or that the build is reproducible.
3. That dependency installation will succeed again (registries change).
4. That the snapshot contains all project state (working tree, LFS, submodules are excluded).
5. That the environment was clean or free of secrets — the runner is customer-controlled.
6. That the operator did not tamper with the runner.
7. That recovery (L6) is possible.
8. That the run occurred at the claimed time (self-asserted timestamp, no trusted time source).
9. That the key was not compromised at signing time.
10. That the code is free of malware (a malicious build can pass every check).

**Item 10 deserves emphasis:** a PASS on a malicious repository is a *feature* of a correct verifier and a *catastrophe* for a trust brand. The receipt must not be usable as a security signal, and the docs must say so explicitly (`THREAT-MODEL.md` currently does not address "PASS on malicious code" as a reputational risk).

---

## 5. Rewritten product language

| Location | Current | Replacement |
|---|---|---|
| Landing headline | "Prove you can rebuild it." | **"Rebuild it on demand — and get a record anyone can check."** |
| Subhead | "…verifies — on a schedule — that it restores. You get a signed receipt, not a promise." | "…re-runs your build from a portable snapshot in a clean environment, and gives you a record of exactly what ran, in what environment, with what result — verifiable offline by anyone, without an account." |
| USP | "The only continuity tool that proves a project restores by actually restoring it…" | "Rebuilds your project from a portable snapshot and records the result in a format a third party can verify offline — across Git hosts, clouds and CI vendors." |
| Badge | "Verified" / "PASS" | **"Rebuilt: build + N checks passed (L1–L4). Not verified: runtime, data, infrastructure."** |
| Receipt title | "Restore receipt" | **"Attested rebuild record"** |
| Limitations | Free-text array, min 1 | **Fixed enum** covering L3 network dependency, L5 check count, L6 exclusion, and snapshot completeness — mandatory, rendered on the receipt face |
| Category | "Software continuity" | **"Build reconstruction and evidence"** (use "continuity" only as the company framing, never in a claim) |

### 5.1 Prohibited words (add to the existing list)
Existing list: permanent, immutable, decentralized, web3, sovereign, trustless, forever.
**Add:** *proves, proof, complete, recovery, disaster, verified (unqualified), guarantee, compliant, audit-ready, can be restored, all state, every dependency, works.*

Each is either unprovable or triggers a professional obligation (audit, compliance, guarantee) the product does not meet.

---

## 6. Findings

| ID | Finding | Status | Severity |
|---|---|---|---|
| RT-002 | "Complete buildable state" is false; five state classes excluded | FALSE | CRITICAL |
| RT-005 | "Proves recovery" asserts C3 while delivering C1–C2 | FALSE | CRITICAL |
| RT-016 | PASS is achievable with zero behavioural checks | CONFIRMED | HIGH |
| RT-017 | Verification object never bound; "verified" is unqualified everywhere | UNSUPPORTED | HIGH |
| RT-018 | L3 (dependencies) is network-dependent but bundled as if self-contained | UNSUPPORTED | HIGH |
| RT-019 | Receipt title implies restore; the artifact is a build record | PARTIALLY CONFIRMED | MEDIUM |
| RT-020 | No receipt field records snapshot completeness | CONFIRMED | HIGH |
| RT-021 | "PASS on malicious code" reputational risk unaddressed in threat model | CONFIRMED | MEDIUM |
| RT-022 | NFR-010 determinism claim is false as written | FALSE | MEDIUM |

**Resolution path:** adopt §3 as a normative capability model in the SRS; add `verification_levels` and `snapshot_completeness` to the receipt (a **v2** schema, since v1 is frozen — see `05`); rewrite all marketing per §5 before any public surface exists; replace the quadrant with the §3.1 matrix.
