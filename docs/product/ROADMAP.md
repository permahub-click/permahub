# Roadmap

Dates assume a 2-person team starting January 2027, with validation running in parallel from December 2026. All gates are evidence-based; slipping a gate slips the roadmap.

---

## Phase 0 — Validation (Dec 2026 – Jan 2027)

| Work | Output | Gate |
|---|---|---|
| 20 interviews (E1) | Loss-event rate, WTP signals | G1 ≥40% concrete loss |
| Concierge restores (E2) | 8 manual verified restores, paid | G2 ≥4 paid |
| Pricing probe (E4) | Price band | ≥$50/mo team median |
| Technical spike | Node+Postgres and Python+Postgres restore in CI | <15 min, 2/2 pass |

**Do not write product code before G1 and the technical spike pass.** The existing repository is not the MVP.

---

## MVP — Alpha (Feb – Mar 2027)

**Goal:** 7 design partners reach a `verified` outcome with the CLI.

| Deliverable | Requirements |
|---|---|
| `init` detection + manifest schema | FR-001/002 |
| `snapshot` with Git bundle, working-tree policy, LFS, submodules, lockfiles, env schema, deploy config, and a derived completeness/exclusion report | FR-003 |
| Secret scanning + block | FR-005 |
| `verify` in local Docker + GitHub Action | FR-006/007/015 |
| Attested rebuild record (receipt v2) with explicit trust model + local verifier (v1 still verifiable) | FR-008/021 (local) |
| `restore` (non-destructive) | FR-011 |
| `--json` + exit codes | FR-013 |
| BYO S3/R2 storage | FR-004 |
| Support matrix badges | FR-023 |
| Minimal control plane: projects, snapshots, receipts | — |

**Exit criteria:** PRD-AC-001, 002, 003, 004, 006 pass; ≥5 partners with a `verified` outcome; zero secret incidents.

---

## V1 — Private beta (Apr – May 2027)

**Goal:** 25 accounts, first revenue.

| Deliverable | Requirements |
|---|---|
| Scheduled verification (weekly default) | FR-009 |
| Drift detection | FR-010 |
| Handover export | FR-012 |
| Plans + entitlements + merchant of record | FR-018 |
| Receipt history (12 months paid) | FR-019 |
| Alerts (email/Slack webhook) | FR-020 |
| Roles (owner/member/viewer) | FR-016 |
| Read-only MCP server | FR-014 |
| Web dashboard (status, receipts, project list) | — |

**Exit criteria:** 10 paying accounts; activation ≥40%; median time-to-first-`verified` outcome <15 min; no P0 security findings.

---

## V1 — Public beta / GA (Jun – Sep 2027)

**Goal:** self-serve growth and trust.

| Deliverable | Requirements |
|---|---|
| Managed storage (US/EU) | FR-004, NFR-015 |
| Open verifier + schema + test vectors + docs (Apache-2.0, ADR-0011) | FR-021 |
| Published key history + revocation list | FR-008 (ADR-0010) |
| Audit log | FR-017 |
| Scoped/agent tokens | FR-024 |
| GitLab CI component | FR-015 |
| DPA, subprocessor list, pen test, disclosure policy | NFR-006/007/008 |
| Status page + SLOs | NFR-003/012 |

**Exit criteria:** 50 paying accounts; ≥70% monthly verification coverage; churn <2%/month; support <1 ticket per 10 active projects per month.

---

## V1.5 — Depth (Q4 2027 – Q1 2028)

| Deliverable | Why |
|---|---|
| Multi-service verification (app + DB + cache) | Real stacks |
| Client-side encryption (age/X25519) | Regulated/sensitive projects |
| Agency white-label + bulk operations | Highest-value segment |
| Slack app + public receipt badges | Retention and growth |
| Stack expansion (Go, Ruby, PHP) | Demand-driven only |
| Non-Git projects (tar fallback) | Long tail |

**Exit criteria:** agency segment ≥30% of revenue; NRR ≥110%.

---

## V2 — Platform (2028)

| Deliverable | Why |
|---|---|
| SSO/SCIM, audit export, retention policies | Enterprise |
| Self-hosted verifier / air-gapped mode | Regulated |
| Infra manifest capture (Terraform/K8s configs, not live state) | Closer to full continuity |
| Receipt format adoption work (in-toto/SLSA alignment) | Standards position |
| Partner integrations (registries, backup vendors) | Distribution |

**Exit criteria:** first enterprise contracts; receipts accepted by an external auditor or procurement process.

---

## Release gates (summary)

| Gate | Criteria |
|---|---|
| Alpha → Private beta | PRD-AC-001..004/006, 5 partners, 0 secrets |
| Private beta → Public beta | 10 paying, activation ≥40%, pen test scheduled |
| Public beta → GA | Pen test closed, DPA, SLOs, 50 paying |
| GA → V1.5 | Churn <2%, NRR ≥105% |
| V1.5 → V2 | Agency ≥30% revenue, enterprise pipeline ≥3 |

---

## What is explicitly not scheduled

Permanent public hosting, FlashNS, custom TLDs, DNS resolver, decentralized compute, token payments, Git hosting, registries, live-cluster DR, and blockchain/permanent-ledger anchoring (ADR-0012 — a transparency log is the preferred mechanism if independent existence proof is ever required). These remain out of roadmap until evidence contradicts this document.

---

## Resourcing

| Period | Team | Focus |
|---|---|---|
| Phase 0 | Founder + 1 engineer (part-time) | Validation, spike |
| MVP | Founder + 1 engineer | CLI, Action, receipts |
| Private beta | +1 engineer (or contractor) | Control plane, billing, dashboard |
| Public beta | 3 engineers + founder (GTM) | Reliability, security, docs |
| V1.5+ | 4–6 | Agency, encryption, stacks |

**Critical hire:** a founding engineer who has built CI/tooling and cares about determinism. Second hire: someone who can run security review and support.
