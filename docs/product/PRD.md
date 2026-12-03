# Product Requirements Document — Permahub Continuity

| Field | Value |
|---|---|
| Version | 1.0 (discovery-stage) |
| Date | 2026-12-02 |
| Owner | Product (CPO role) |
| Status | Proposed — pending validation gates G1–G5 |
| Supersedes | The v1 "permanent public publishing" product scope |
| Related | `docs/product-strategy/`, `docs/engineering/SRS.md`, `docs/product/FEATURE-MATRIX.md` |

**Requirement ID convention:** `PRD-FR-nnn` functional, `PRD-NFR-nnn` non-functional, `PRD-AC-nnn` acceptance, `PRD-US-nnn` user story, `PRD-RISK-nnn`, `PRD-Q-nnn` open question. IDs are stable and referenced by the backlog.

---

## 1. Executive summary

Permahub will become a **software continuity** product: it captures a project's committed state plus its declared build recipe and dependency inputs, rebuilds that state in a clean environment, and emits an attested rebuild record that states its own coverage and trust model. It does not claim to capture "complete" project state; every capture reports what it could not include. The initial market is small product teams and agencies; the operating model is CLI/CI first with an MCP surface for agents. The existing permanent-hosting/FlashNS capabilities are preserved as a demo but are outside the product roadmap. **Sections marked (ADR-0010…0014) are aligned to those Proposed ADRs and remain provisional until they are ratified.**

MVP scope is deliberately narrow: two stacks, one storage backend plus BYO bucket, verification executed in customer CI, attested rebuild records, restore, export, and a minimal web view. No hosted runner fleet, no billing beyond plan checks, no enterprise controls.

---

## 2. Product vision

Every software project should be recoverable by someone who did not build it — and that recovery should be provable. See `docs/product-strategy/04-product-vision.md`.

---

## 3. Problem statement

Teams can store code and artifacts but cannot answer, with evidence:
1. What exactly is required to rebuild this project today?
2. Does a restore actually work, and how long does it take?
3. Can we prove either to a client, contractor or auditor?
4. Will this still be true if our Git host, registry or cloud provider changes?

Existing tools cover fragments (Git, CI artifacts, registries, backup) and leave recovery to tacit knowledge. CI artifacts expire in 90 days by default; instance backups exclude configuration and object storage; provenance attestations assert builds, not restorability.

---

## 4. Target users

| Priority | User | Role in purchase |
|---|---|---|
| P0 | Technical founder / CTO, 2–20 person product team | Buyer and daily user |
| P0 | Agency technical director, 5–50 people, 20+ client projects | Buyer; per-project expansion |
| P1 | AI-heavy senior engineer | Recommender and daily user; drives MCP adoption |
| P2 | Platform/DevOps lead, 100+ people | Expansion buyer (year 2+) |
| P2 | OSS maintainer | Free-tier credibility, standards alignment |

---

## 5. Personas and JTBD

See `docs/product-discovery/02-personas-jtbd.md`. Core jobs served in MVP: J1 (restore known-good state), J2 (checkpoint fast changes), J3 (handover), J5 (evidence). J4 partially (lockfiles/bundle). J6 by provider-neutral storage. J7 (permanent public hosting) is explicitly out.

---

## 6. Positioning

See `docs/product-strategy/02-positioning.md`. Summary: "Snapshot the buildable state. Verify the restore. Keep the receipt."

---

## 7. Goals and non-goals

### Goals (12 months)
- G1: 100 projects with at least one passing verified restore.
- G2: 20 paying accounts; ≥$8K MRR.
- G3: Median time-to-first-receipt <15 minutes for a supported stack.
- G4: ≥70% of active projects verify at least monthly.
- G5: Zero incidents of secret material captured in a snapshot.

### Non-goals (explicit)
- N1: Git hosting, code review, CI compute.
- N2: General artifact registry / package proxy.
- N3: Permanent public web hosting, custom TLDs, DNS resolver as a product.
- N4: Live infrastructure DR (Kubernetes/DB failover).
- N5: Multi-cloud runtime abstraction or deployment platform.
- N6: Crypto payments, token, or "permanent storage" marketing.
- N7: Enterprise SSO/compliance in MVP.
- N8: An LLM in the critical path of snapshot, restore or verification.
- N9: Writes to a permanent public ledger (blockchain anchoring). If independent existence proof is ever required, a transparency log is preferred (ADR-0012).

---

## 8. User stories (selected, traceable)

| ID | Story | Requirements |
|---|---|---|
| PRD-US-001 | As a founder, I want Permahub to detect my stack and build command so I can snapshot without writing config. | FR-001, FR-002 |
| PRD-US-002 | As a founder, I want a snapshot to include source, lockfiles, build recipe, env var names and deploy config. | FR-003, FR-005 |
| PRD-US-003 | As a founder, I want CI to verify the snapshot restores in a clean environment and tell me exactly what failed. | FR-006, FR-007, FR-008 |
| PRD-US-004 | As an engineer, I want to restore a snapshot into a new directory without touching my working tree. | FR-011 |
| PRD-US-005 | As an agency director, I want to export a client handover bundle that rebuilds without a Permahub account. | FR-012 |
| PRD-US-006 | As an AI-heavy engineer, I want my agent to create a checkpoint and read the latest receipt via MCP. | FR-013, FR-014 |
| PRD-US-007 | As a team lead, I want a weekly email/Slack showing verification status and drift. | FR-009, FR-010, FR-020 |
| PRD-US-008 | As a skeptic, I want to verify a receipt's signature without trusting Permahub's servers. | FR-021 |
| PRD-US-009 | As a customer, I want my snapshots in my own bucket and exportable if I leave. | FR-004, FR-012 |

---

## 9. Functional requirements

### 9.1 Project and manifest

| ID | Requirement | Priority |
|---|---|---|
| PRD-FR-001 | `permahub init` must detect project type, package manager, lockfiles, build/test commands, runtime version files, Dockerfile, and deployment config from the working tree, and write a `permahub.yaml` manifest. | P0 |
| PRD-FR-002 | The manifest must be human-editable, schema-validated, and show a diff between detected and declared values before the first snapshot. | P0 |
| PRD-FR-003 | `permahub snapshot` must produce a content-addressed bundle containing: committed Git objects and refs (or a documented fallback for non-Git projects), the working-tree state required by project policy, Git LFS objects, submodule contents, lockfiles, manifest, env **schema**, deployment config, and a metadata file with tool versions. It must emit a derived completeness status (`complete`/`partial`/`degraded`) with an itemised exclusion list (ADR-0014). | P0 |
| PRD-FR-004 | Bundles must be written to a configured storage backend: S3-compatible bucket (BYO) or Permahub-managed storage. Writes must be idempotent by content digest. | P0 |
| PRD-FR-005 | Secret scanning must run before upload and block on high-confidence matches (private keys, cloud credentials, `.env` values). Env values must never be captured by default. | P0 |

### 9.2 Verification

| ID | Requirement | Priority |
|---|---|---|
| PRD-FR-006 | `permahub verify <snapshot>` must restore the bundle into a clean temporary environment, execute the declared build, and run declared smoke checks. | P0 |
| PRD-FR-007 | Verification must support execution in the customer's CI (GitHub Actions first) without requiring Permahub-hosted compute. | P0 |
| PRD-FR-008 | Each verification must emit an **attested rebuild record** (receipt v2) containing: `content_digest`, project and workspace identifiers, `trust_model`, `issuer_identity`, `ci_binding`, `verification_levels`, `snapshot_completeness`, `outcome` (`verified`/`partial`/`failed`), checks executed with results, environment fingerprint, self-asserted timestamps, `limitations` from a fixed enum, a nonce, and a signature over canonical bytes (ADR-0010). | P0 |
| PRD-FR-009 | Scheduled verification must dispatch to the customer's CI at a configurable cadence (default weekly) and record the observation: `dispatch_failed`, `missed` (no receipt within the expected window) or `observed`. Permahub never enforces run timeouts and never reports a run as `running` (ADR-0013). | P0 |
| PRD-FR-010 | Drift detection must compare consecutive manifests/snapshots and report added/removed/changed inputs (dependencies, env names, build commands, runtime versions). | P1 |

### 9.3 Recovery and handover

| ID | Requirement | Priority |
|---|---|---|
| PRD-FR-011 | `permahub restore <snapshot>` must restore into a new directory by default; overwriting requires `--force` plus interactive confirmation or `--yes` in non-interactive mode. | P0 |
| PRD-FR-012 | `permahub export <snapshot>` must produce a portable archive + receipt + README that restores with only standard tools and the Permahub open-source CLI (no account, no network to Permahub). | P0 |
| PRD-FR-013 | All CLI commands must support `--json` with stable schemas, deterministic exit codes (0 success, 2 usage, 3 verification failure, 4 integrity failure, 5 auth, 6 network), and no interactive prompts in JSON mode. | P0 |

### 9.4 Agent and automation surfaces

| ID | Requirement | Priority |
|---|---|---|
| PRD-FR-014 | An MCP server must expose `snapshot.create`, `snapshot.list`, `verify.run`, `receipt.get`, and `project.status` with scoped tokens; destructive operations must not be exposed. | P1 |
| PRD-FR-015 | A reusable GitHub Action must wrap snapshot/verify with inputs for project, cadence and smoke command, and output receipt ID and status. | P0 (distribution) |

### 9.5 Accounts, teams, evidence

| ID | Requirement | Priority |
|---|---|---|
| PRD-FR-016 | Workspaces must support owner/member/viewer roles; viewers can read receipts but not trigger snapshots or restores. | P1 |
| PRD-FR-017 | An audit log must record snapshot, verify, restore, export, member and token events with actor, timestamp, IP and object digest. | P1 |
| PRD-FR-018 | Plans must enforce project/seat/history limits and expose upgrade paths; entitlements must be checked server-side. | P1 |
| PRD-FR-019 | Receipt history must be retained per plan (7 days free, 12 months team/agency, configurable enterprise) and be exportable. | P1 |
| PRD-FR-020 | Alerts must notify on `dispatch_failed`, `missed`, `observed_failed` and `observed_partial`, and on first recovery after failure, via email and Slack/webhook. An alert can never fire for a run outcome without a receipt, except for dispatch failure or absence (ADR-0013). | P1 |
| PRD-FR-021 | An open-source verifier must validate a receipt's signature and contents offline, with a published schema and test vectors. | P1 |
| PRD-FR-022 | Project deletion must remove metadata and managed bundles within 30 days, with a documented backup-retention caveat for customer-owned storage. | P0 |
| PRD-FR-023 | The UI/CLI must display per-stack support (`supported`/`partial`/`unsupported`), snapshot completeness, and receipt `outcome`, and must refuse to present a `partial` outcome or a `partial`/`degraded` snapshot as verified (ADR-0010, ADR-0014). | P0 |
| PRD-FR-024 | Tokens must be scoped (project, action, expiry) and revocable; agent tokens must be read-only by default. | P1 |

---

## 10. Non-functional requirements

| ID | Requirement | Target | Rationale / status |
|---|---|---|---|
| PRD-NFR-001 | Snapshot overhead | ≤10% of bundle size in metadata; ≤60 s for a 500 MB repo on a typical laptop | Provisional; measured in E3 |
| PRD-NFR-002 | Verification duration | Median ≤8 min for supported stacks; hard timeout 30 min | CI economics |
| PRD-NFR-003 | Control-plane availability | 99.9% monthly | Receipts must be retrievable; verification runs in CI so outage does not block recovery |
| PRD-NFR-004 | Bundle durability | 3 copies across ≥2 storage locations when managed; customer-owned storage documented as single-location unless versioned | Provisional |
| PRD-NFR-005 | Integrity | SHA-256 per stored object plus `content_digest` verified before any restore; mismatch aborts | Non-negotiable |
| PRD-NFR-006 | Confidentiality | TLS 1.2+ in transit; AES-256-GCM at rest for managed storage; optional client-side encryption for bundles (age/X25519) | Detailed contract in SRS |
| PRD-NFR-007 | Secret safety | No env values captured by default; scanner blocks upload; zero secret incidents | Non-negotiable |
| PRD-NFR-008 | Privacy | Telemetry opt-in; no source contents, file names or env values in telemetry | GDPR posture |
| PRD-NFR-009 | Portability | `export` restores without Permahub services; format documented | Strategic |
| PRD-NFR-010 | Determinism | Same `content_digest` + same pinned image ⇒ same check outcomes and same `verification_levels` (timing and network variance excluded) | Enables trust |
| PRD-NFR-011 | Accessibility | WCAG 2.1 AA for web surfaces | Legal/ethical |
| PRD-NFR-012 | Observability | Structured logs, traces for snapshot/verify, error taxonomy, SLO dashboards | Operations |
| PRD-NFR-013 | Cost | ≤$0.50 variable cost per verification excluding customer CI | Unit economics |
| PRD-NFR-014 | Compatibility | macOS, Linux; Windows via WSL2 (documented) | Developer reach |
| PRD-NFR-015 | Data residency | Managed storage region selectable (US/EU) by GA | Enterprise readiness |

---

## 11. User journeys

Primary: Connect → Snapshot → Verify → Schedule → Restore/Export. See `docs/product-discovery/03-user-journeys.md` for step-level states. Secondary: agent checkpoint; agency handover; incident recovery.

---

## 12. Feature specifications (MVP detail)

### 12.1 Manifest (`permahub.yaml`)
Fields: `version`, `project`, `stack`, `runtime`, `package_manager`, `build`, `test`, `smoke`, `env` (names + required/optional + description), `services` (postgres/redis, version), `deploy` (target + config file paths), `storage` (backend, bucket, prefix, encryption), `verification` (cadence, image, timeout), `exclude` (globs). Schema published; unknown keys rejected.

### 12.2 Snapshot algorithm
1. Validate manifest; run secret scan; compute file inventory.
2. Create Git bundle (`git bundle create --all`) or tar fallback with explicit warning.
3. Collect lockfiles, runtime version files, Dockerfile/compose, deploy config, CI config.
4. Compute `content_digest` over the content set only (manifest hash, source revision, stored objects, completeness). Capture metadata — snapshot ULID, timestamp, tool versions, storage binding — is excluded from the digest (ADR-0014).
5. Write objects and `bundle.json` to storage; verify read-back of every object and of `content_digest`.
6. Record snapshot metadata (no contents) in control plane, deduplicated by `(workspace_id, content_digest)`.
7. Output snapshot ID, `content_digest`, size, completeness status, and the itemised excluded classes — on every run, not only on warnings.

### 12.3 Verification algorithm
1. Fetch the bundle by `content_digest`; verify every object hash and the digest.
2. Create clean workspace and container/image per manifest (default: official runtime image + service containers).
3. Restore source; install dependencies from lockfile with network access logged.
4. Run build command with timeout; capture exit code and tail of logs (redacted).
5. Run smoke checks (user-defined commands or HTTP probes) with timeout.
6. Derive `outcome` (ADR-0014 §Outcome derivation): `verified` only if integrity, dependency install, build and at least one non-trivial behavioural check pass, completeness is `complete`, and no hermetic claim is contradicted; `partial` if integrity and build pass but a behavioural check is absent or trivial, or completeness is `partial`/`degraded`; otherwise `failed` with a category (`integrity`, `dependency`, `build`, `runtime`, `smoke`, `timeout`, `environment`).
7. Canonicalize the record, sign it according to the declared `trust_model`, store the exact canonical bytes, and return. A CI-side timeout yields `outcome: failed` with category `timeout`; Permahub does not terminate the run.

### 12.4 Receipt format
Receipt v2 (JSON) with `receipt_version`, `trust_model`, `issuer`/`issuer_identity`, `project_id`, `content_digest`, `source_revision`, `ci_binding`, `verification_levels`, `snapshot_completeness`, `outcome`, `checks[]`, self-asserted `started_at`/`finished_at`/`duration_ms`, `environment`, `limitations[]` (fixed enum), `nonce`, and a `signature` over the canonical bytes. The signature attests only that the keyholder asserted these bytes: the record is independently verifiable evidence only when `trust_model` is `keyless` (ADR-0010). Receipt v1 remains verifiable forever.

---

## 13. Acceptance criteria

| ID | Criterion | Verifies |
|---|---|---|
| PRD-AC-001 | On a fresh clone of a supported sample repo, `init` + `snapshot` + `verify` yields a record with `outcome: verified` in <15 minutes, after the user enters one behavioural (smoke) check. | FR-001/003/006 |
| PRD-AC-002 | Deleting a random object from storage causes verification to fail with `integrity` and no partial restore. | FR-006, NFR-005 |
| PRD-AC-003 | A repo containing an AWS key in `.env` is blocked before upload with a specific message. | FR-005, NFR-007 |
| PRD-AC-004 | `restore` into an existing non-empty directory without `--force` exits non-zero and changes nothing. | FR-011 |
| PRD-AC-005 | `export` bundle restores on a machine with no Permahub account and no network access to Permahub. | FR-012, NFR-009 |
| PRD-AC-006 | `--json` output validates against the published schema and exit codes match the taxonomy. | FR-013 |
| PRD-AC-007 | Receipt verification succeeds with the open verifier and fails if one byte of the body changes. | FR-021 |
| PRD-AC-008 | A scheduled dispatch that cannot start a CI run produces `dispatch_failed` and an alert within 5 minutes; a dispatched run with no receipt by the expected window becomes `missed`, not `failed`. | FR-009/020 |
| PRD-AC-009 | A second consecutive snapshot with a changed dependency reports the exact package diff. | FR-010 |
| PRD-AC-010 | Agent token cannot trigger restore or delete; attempting returns 403 with a machine-readable error. | FR-014/024 |
| PRD-AC-011 | An unsupported stack, or a snapshot with `completeness: partial`, produces `outcome: partial` and the record enumerates which checks were skipped and which state classes were excluded. | FR-023 |
| PRD-AC-012 | Project deletion removes metadata within 24 hours and managed bundles within 30 days. | FR-022 |

---

## 14. Edge cases

1. Monorepo with multiple apps → one project per app or a workspace-aware manifest; MVP supports one build target per project.
2. Private Git submodules → bundled if credentials are available at snapshot time; otherwise flagged in receipt.
3. Native dependencies requiring system packages → declared in manifest; the verification image must include them; otherwise `outcome: failed` with category `environment`.
4. Databases with state → MVP captures schema/migrations, not data; state capture is explicitly out of scope and disclosed.
5. Non-Git projects → tar fallback with a warning; no commit SHA.
6. Repos >2 GB → chunked upload; snapshot may exceed plan limits; explicit error.
7. Secrets injected at build time → captured as names only; verification uses placeholder values and reports which were missing.
8. Network-dependent builds → verification logs network access; flaky FAILs classified `dependency`.
9. Concurrent verification of same snapshot → idempotent by digest; second run returns existing receipt or a distinct run ID.
10. Clock skew / replay → receipts carry self-asserted timestamps and a `nonce`; the verifier reports record age and never asserts present state. Consumers apply their own freshness policy; a historical record is not invalidated by age.

---

## 15. Error states

| Code | Condition | User-visible behaviour | Recovery |
|---|---|---|---|
| E-AUTH | Invalid/expired token | "Token expired; run `permahub auth login`" | Re-auth |
| E-SCHEMA | Manifest invalid | Field-level errors with line numbers | Edit manifest |
| E-SECRET | Secret detected | File + pattern name, value redacted | Remove/rotate secret |
| E-INTEGRITY | Hash mismatch | "Bundle corrupt at object X; nothing was restored" | Re-snapshot from source |
| E-DEP | Dependency install failed | Package manager output tail, lockfile hash | Fix lockfile / registry access |
| E-BUILD | Build failed | Command, exit code, redacted log tail | Fix code/config |
| E-SMOKE | Smoke check failed | Probe output | Fix app or check |
| E-TIMEOUT | Exceeded budget | Phase and elapsed time | Raise timeout / optimize |
| E-QUOTA | Plan limit | Current usage, upgrade link | Upgrade |
| E-NETWORK | Control plane unreachable | Local snapshot/verify continues; receipt stored locally and uploaded on reconnect | Retry |

---

## 16. Permissions and access control

| Role | Snapshot | Verify | Restore | Export | Receipts | Members | Billing | Tokens |
|---|---|---|---|---|---|---|---|---|
| Owner | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Member | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | own |
| Viewer | — | — | — | ✓ | ✓ | — | — | — |
| Agent (scoped) | ✓* | ✓ | — | — | read | — | — | — |
| CI token | ✓ | ✓ | — | — | read | — | — | — |

\* Agent snapshot allowed only with an explicit `agent` scope and a project allowlist. Restore/delete are never exposed to agent tokens.

---

## 17. Security and privacy requirements

1. No secrets in bundles by default; scanner blocks high-confidence patterns; env values opt-in only with client-side encryption.
2. Receipts are Ed25519-signed over canonical bytes. The trust model is explicit in the record: `self` (customer-held key — a record, not evidence), `notary` (Permahub KMS key — a notarised claim), or `keyless` (CI-identity attestation — the only model offered as independently verifiable evidence). Keys are never reused across purposes; signed key history and revocation are published before any third-party reliance claim (ADR-0010).
3. Managed storage: AES-256-GCM, per-object data keys, key rotation ≤90 days, documented nonce strategy (see SRS).
4. Tenant isolation enforced in every query by `workspace_id`; no cross-tenant object access.
5. Tokens: short-lived (≤24 h), scoped, revocable; agent tokens read-only by default.
6. Audit log immutable for 12 months (append-only storage).
7. DPA and subprocessor list published before paid GA.
8. Vulnerability disclosure policy and a pre-GA penetration test.

---

## 18. Analytics and telemetry

Opt-in only. Events: `snapshot_created`, `verify_started/finished` (result, category, duration), `restore_finished`, `export_created`, `receipt_verified_externally`, `onboarding_step` (funnel), `agent_call` (tool name, no payload). Never collected: source, file names, env values, logs, repository URLs, customer identifiers beyond a workspace pseudonym.

---

## 19. Success metrics

| Metric | Definition | Target (12 mo) |
|---|---|---|
| North Star | Projects with a verified restore in the last 30 days | 100 |
| Activation | New workspace reaches a first `verified` outcome ≤24 h | ≥50% |
| Time to first receipt | Median minutes | <15 |
| Verification pass rate | `verified` / total observed receipts | ≥85% (excluding induced failures) |
| Monthly verification coverage | Active projects verified ≥1×/month | ≥70% |
| Paid conversion | Trial → paid within 30 days | ≥8% |
| Net revenue retention | 12-month cohort | ≥105% |
| Logo churn | Monthly | <1.5% |
| Secret incidents | Count | 0 |
| Receipts verified externally | Count | ≥50 by month 12 |

---

## 20. Release strategy

- **Alpha (weeks 1–6):** 7 design partners, CLI only, 2 stacks, manual scheduling.
- **Private beta (weeks 7–12):** GitHub Action, receipts, restore/export, minimal web view.
- **Public beta (months 4–6):** self-serve signup, plans, scheduled verification, MCP (read-only).
- **GA (month 7–9):** SLA for control plane, DPA, pen test, managed storage in US/EU.
- **Enterprise (month 12+):** SSO, audit export, retention policies.

Gate: no public beta until PRD-AC-001..007 pass and zero secret incidents in alpha.

---

## 21. Dependencies

| Dependency | Risk | Mitigation |
|---|---|---|
| Git hosts and their APIs | Rate limits, policy changes | CLI operates on local repos; APIs optional |
| CI providers (GitHub Actions first) | Runner limits, minutes cost | Document requirements; support self-hosted runners |
| Object storage (S3/R2) | Credential/region issues | BYO with tested setup guides; managed fallback |
| Container runtime (Docker/Podman) | Availability on customer machines | Detect and guide; support CI-only verification |
| Package registries | Outages/removals | Cache layers in verification image; record registry access |
| Standards (SLSA/in-toto) | Format evolution | Follow, don't fork; version the receipt schema |

---

## 22. Risks

| ID | Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|---|
| PRD-RISK-001 | Customers do not pay for insurance-like value | High | Fatal | Sell evidence/handover; validate in E2/E4 |
| PRD-RISK-002 | Verification cannot generalize across stacks | High | High | Two stacks first; support matrix; community recipes |
| PRD-RISK-003 | Platform bundles the feature | Medium | High | Integrate; own cross-provider/handover |
| PRD-RISK-004 | Churn after one-time use | High | High | Recurring schedule; drift alerts; monthly evidence |
| PRD-RISK-005 | A false `verified` outcome damages trust | Medium | Fatal | Conservative criteria; explicit check list; no overclaiming |
| PRD-RISK-006 | Secret leakage in snapshot | Medium | Fatal | Scanner, defaults, tests, incident process |
| PRD-RISK-007 | Verification compute cost | Medium | Medium | Customer CI; caching; frequency tiers |
| PRD-RISK-008 | Legal exposure from "verified" claims | Low | High | Precise scope, disclaimers, no guarantee language |

---

## 23. Open questions

| ID | Question | Owner | Needed by |
|---|---|---|---|
| PRD-Q-001 | Which two stacks first? (Node+Postgres vs Python+Postgres) | Product | Alpha |
| PRD-Q-002 | Should managed storage exist in beta, or BYO only? | Product/Eng | Beta |
| PRD-Q-003 | Is CI-executed verification acceptable to buyers who want "one click"? | Product | E3 |
| PRD-Q-004 | What is the minimum smoke check users will define? | Design | Alpha |
| PRD-Q-005 | Can receipts be made SLSA/in-toto compatible without confusing buyers? | Eng | Beta |
| PRD-Q-006 | Does the free tier need verification, or only snapshots? | Product | Pricing test |
| PRD-Q-007 | What is the liability posture for a `verified` record whose project later fails? | Legal | GA |
| PRD-Q-008 | Do agencies need client-facing branding in beta? | Product | E7 |
