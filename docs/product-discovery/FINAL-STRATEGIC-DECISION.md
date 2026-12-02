# Final Strategic Decision Memo

**To:** Founder
**From:** Product discovery mission
**Date:** 2026-12-02
**Status:** Recommendation, conditional on validation gates G1–G5
**Strategic confidence: MEDIUM-LOW** (see §21)

---

## 1. What exactly is Permahub?

A **software continuity** product. It captures everything needed to rebuild a project — source, lockfiles, build recipe, environment shape, deployment configuration — stores it portably, and **verifies by execution that it restores**, issuing a signed receipt.

It is not a hosting company, not a storage network, and not a Git host.

## 2. What category does it belong to?

**Software continuity and recovery assurance** — a sub-category between artifact management (what was built) and backup/DR (data recovery), differentiated by *executed proof of rebuildability*.

## 3. Who is the initial ideal customer?

**A technical founder/CTO of a 2–20 person product team**, and **an agency technical director with 20+ client projects**. Both have production risk, a decider who feels it, and a card-sized budget.

## 4. What is the most painful problem it solves?

"We do not know — and cannot prove — that we can rebuild what we shipped." The build recipe lives in someone's head, CI artifacts expire in 90 days, backups copy data but never test recovery, and when something breaks the team improvises.

## 5. What is the primary use case?

**Scheduled verification of a production project**: capture a snapshot, restore it in a clean CI environment, build it, run smoke checks, and produce a receipt. Secondary: real incident recovery; client/contractor handover; agent checkpoints.

## 6. Why will customers choose it?

Because it answers a question no current tool answers with evidence: *does it actually restore?* The receipt is concrete, shareable and verifiable offline. It costs less than an hour of senior engineer time per month.

## 7. What is its strongest USP?

> **The only continuity tool that proves a project restores by actually restoring it — in a clean environment, on a schedule — and gives you a signed receipt you can show a client, contractor or auditor.**

## 8. What is its realistic moat?

Not code, storage or cryptography. The moat is:
1. **A restore-recipe corpus** accumulated from real failures across stacks (EMERGING).
2. **Receipt history and trust** embedded in handovers and audits (POTENTIAL).
3. **Workflow embedding** in CI and agent loops (EMERGING).
4. **Structural neutrality** as a cross-provider verifier (EXISTING but not exclusive).

No network effects. Do not claim any.

## 9. Who are its most important competitors?

- **Inertia and DIY** (`git bundle`, restic, READMEs) — the real competitor.
- **GitHub/GitLab** — free, entrenched, and the most likely bundler of a basic version.
- **Backup suites** (Veeam, Rubrik, Commvault) — own the recovery budget but not project semantics.
- **Artifact registries** (JFrog, Sonatype) — own artifacts but not environment/rebuild.
- **Decentralized storage** (Arweave/ArDrive, IPFS pinning) — commodity storage, not recovery.

## 10. Why is it better than the current alternatives?

- vs. GitHub: GitHub stores code; Permahub proves it still builds.
- vs. backup: backup copies data; Permahub re-runs the build and checks.
- vs. registries: registries keep artifacts; Permahub keeps the recipe and the proof.
- vs. DIY: a script does not capture environment, schedule, validate, sign or alert.

## 11. What is the MVP?

A CLI + GitHub Action + minimal control plane for **two stacks** (Node/Bun + Postgres, Python + Postgres):
`init` → `snapshot` → `verify` (CI) → signed receipt → `restore` → `export`.
BYO S3-compatible storage; no hosted runners; no billing beyond plan checks; no enterprise features. See `docs/product/PRD.md` and `IMPLEMENTATION-PLAN.md`.

## 12. What should not be built?

- Permanent public hosting, FlashNS, custom TLDs, DNS resolver.
- Git hosting, PR review, CI compute, artifact registry.
- Live Kubernetes/DB failover DR.
- Decentralized compute (Aleph), token/crypto payments.
- Enterprise SSO/compliance in year 1.
- An LLM that decides pass/fail or signs receipts.
- "Permanent/immutable" marketing claims.

## 13. How does AI change the product?

- **As an operator:** agents can checkpoint and verify through CLI/MCP with scoped, non-destructive tokens.
- **As a diagnostician:** models explain failures and suggest fixes; they never decide results.
- **As a development accelerant:** AI drafts detectors, docs and tests, but trust surfaces stay deterministic and human-reviewed.

AI is an architectural capability at the *edges*, not the source of truth. See `docs/ai/`.

## 14. What is the recommended architecture?

Local-first CLI + modular-monolith control plane (Hono + PostgreSQL + RLS) + object storage (BYO default) + verification executed in customer CI + frozen receipt schema (Ed25519 over JCS) + open verifier. No broker, no microservices, no runner fleet. See `ARCHITECTURE.md` and ADR-0001…0009.

## 15. How does it make money?

Free (1 project, manual verify) → **Team $49/mo** (5 projects, weekly schedule, 12-month history) → **Agency $199/mo** (20 projects, handover exports, white-label) → Enterprise from $1,500/mo (SSO, audit, self-hosted verifier). Per-project pricing, storage pass-through, no per-verification metering.

## 16. How should it acquire its first customers?

1. Design partners (7) from founder network and communities.
2. GitHub Marketplace Action.
3. "Restore drill" content with real receipts (pass and fail).
4. Agency handover playbook (restore one real client project live).
5. MCP listing for agent-heavy developers.

## 17. What must be validated before scaling?

- ≥40% of 20 interviewed teams had a concrete rebuild/restore failure in 12 months (E1).
- ≥4 of 8 concierge restores convert to paid (E2).
- Median WTP ≥$50/month for a small team (E4).
- 7/10 users reach a PASS receipt unaided in <15 minutes (E3).
- Cross-language receipt verification parity (P5) and 100% mutation rejection.
- Zero secret incidents in alpha.

## 18. What are the top five risks?

1. **Nobody pays for insurance-like value** → fatal; mitigated by selling evidence/handover and testing E2/E4 early.
2. **Verification does not generalize** across stacks → high; mitigated by two-stack focus and explicit support matrix.
3. **Platform bundling** (GitHub/GitLab ships restore drills) → high; mitigated by cross-provider and agency positions.
4. **Churn after one-time use** → fatal to the model; mitigated by recurring schedule, drift alerts, evidence reports.
5. **False PASS or secret leak destroys trust** → fatal; mitigated by conservative checks, scanners, and open verification.

## 19. What is the 90-day execution plan?

| Days | Work |
|---|---|
| 1–14 | 20 interviews; 2 manual restores; schemas + receipt vector; pricing probe |
| 15–30 | CLI init/snapshot/verify local; secret scanner; 5 design partners |
| 31–45 | GitHub Action; receipt signing; restore; export; control-plane skeleton |
| 46–60 | Private beta (25 accounts); scheduling; alerts; first paid |
| 61–75 | Drift, roles, audit, billing; pen-test booking |
| 76–90 | Go/no-go against G1–G5; public-beta readiness or pivot decision |

## 20. What would cause the strategy to be abandoned or changed?

- <25% of teams report a rebuild/restore failure (pain not acute) → re-test the agent-checkpoint thesis or stop.
- Concierge restores cannot be sold (≤1 paid of 8) → no willingness to pay; consider enterprise-only or shutdown.
- GitHub ships free verified restore within 12 months → pivot to agency white-label/handover or become an integration.
- Verification cannot reach 70% success on supported stacks → narrow to a niche or remain a service business.
- A trust-surface incident (false PASS, cross-tenant leak) in beta → stop, fix, re-earn trust before growth.

---

## 21. Strategic confidence

**MEDIUM-LOW.**

**Why not higher:** no primary interviews were conducted; willingness to pay for "continuity" is unproven; verification across stacks is hard; the market is large in aggregate but the project-level budget line does not yet exist; the existing repository has no product-market evidence.

**Why not lower:** the problem is structurally real and documented (artifact expiry, partial backups, provider incidents); the technical approach is feasible with a small team and near-zero capex; there is no incumbent owning the job; and the receipt is a concrete, testable artifact that can be sold and verified.

**What would raise confidence to HIGH:** E1+E2+E3+E4 all pass, 10 paying accounts, and 30 days of retained scheduled verification.

---

## 22. The one thing to remember

Permahub's future is not "store it forever". It is **"prove you can get it back"**. Every document in this package is downstream of that sentence.
