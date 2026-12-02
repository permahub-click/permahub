# Implementation Plan

**Objective:** deliver a vertical slice that proves the thesis — *one command captures a project, CI verifies it restores, a signed receipt proves it* — before broadening.

**Team assumption:** 1 founder (product/GTM, part-time engineering) + 1 senior engineer. Add a third engineer at private beta.

---

## 1. Vertical slice (the only thing that matters first)

```
init → snapshot → verify (GitHub Action) → receipt → restore
```

**Supported at slice:** one Node/Bun + Postgres sample app and one Python + Postgres sample app, GitHub Actions, R2/S3 BYO storage.

**Out of slice:** dashboard, billing, teams, scheduling, MCP, GitLab, managed storage, encryption, multi-service.

**Exit criteria:** PRD-AC-001/002/003/004/006 pass; 5 design partners have a PASS receipt; zero secrets.

---

## 2. Work breakdown structure

### M0 — Validation spike (week 1)
| Task | Output | Depends |
|---|---|---|
| M0.1 Manifest schema draft | `manifest.v1.json` + validator | — |
| M0.2 Bundle format draft | `bundle.v1.json` + digest function | M0.1 |
| M0.3 Manual restore of 2 sample apps | Proof of build/smoke in clean container | — |
| M0.4 GitHub Action prototype | Runs snapshot/verify in CI | M0.2 |
| M0.5 Secret scanner prototype | Blocks seeded secrets | M0.1 |

### M1 — CLI core (weeks 2–4)
| Task | Output | Depends |
|---|---|---|
| M1.1 `init` detection | Node/Python detectors + manifest | M0.1 |
| M1.2 `snapshot` | Git bundle/tar, objects, digest, storage adapter | M0.2 |
| M1.3 storage adapters | S3/R2 (sigv4 or SDK), local dir | M0.2 |
| M1.4 secret scan | Pre-upload block | M0.5 |
| M1.5 `verify` local | Docker/Podman clean run, build, smoke | M0.3 |
| M1.6 receipt + signer | Receipt v1, Ed25519, JSON output | M1.5 |
| M1.7 `restore` | Non-destructive, integrity-first | M1.2 |
| M1.8 `--json` + exit codes | Stable machine contract | M1.1–M1.7 |

### M2 — CI + evidence (weeks 4–6)
| Task | Output | Depends |
|---|---|---|
| M2.1 GitHub Action | Inputs/outputs, artifact upload, fail on FAIL | M1.5 |
| M2.2 Control plane MVP | Workspaces/projects/snapshots/receipts API | M1.6 |
| M2.3 Auth | Email/OAuth + CI tokens | M2.2 |
| M2.4 Receipt storage + index | Immutable receipts, read API | M2.2 |
| M2.5 Open verifier | CLI verify receipt, published schema | M1.6 |
| M2.6 `export` | Self-contained archive + RESTORE.md | M1.7 |

### M3 — Private beta (weeks 7–10)
| Task | Output | Depends |
|---|---|---|
| M3.1 Web console (read-only) | Projects, receipts, settings | M2.2 |
| M3.2 Plans/entitlements | Limits + upgrade path | M2.2 |
| M3.3 Billing (merchant of record) | Checkout, webhooks, portal | M3.2 |
| M3.4 Scheduling | Cron + CI dispatch | M2.1 |
| M3.5 Alerts | Email + Slack webhook | M3.4 |
| M3.6 Drift | Manifest diff + severity | M1.1 |
| M3.7 Roles | owner/member/viewer | M2.3 |
| M3.8 Audit log | Append-only events | M2.2 |

### M4 — Public beta / GA hardening (weeks 11–18)
| Task | Output | Depends |
|---|---|---|
| M4.1 Managed storage | US region, encryption, export | M1.3 |
| M4.2 MCP server | Read + snapshot/verify tools | M2.2 |
| M4.3 GitLab CI component | Second ecosystem | M2.1 |
| M4.4 Security hardening | Pen test, RLS tests, threat model validation | M3.7 |
| M4.5 SLOs/observability | Dashboards, alerts, status page | M2.2 |
| M4.6 Docs | Onboarding, stack guides, runbooks | M1–M3 |

---

## 3. Dependency graph and critical path

```mermaid
flowchart LR
  M0 --> M1 --> M2 --> M3 --> M4
  M0.3 --> M1.5
  M1.6 --> M2.5
  M2.2 --> M3.1
  M3.2 --> M3.3
  M3.4 --> M3.5
  M4.1 --> M4.4
```

**Critical path:** M0.2 → M1.2 → M1.5 → M1.6 → M2.1 → M2.4 → M3.4 → M4.4.
Any delay in the bundle format or the clean-run executor delays everything.

---

## 4. Engineering task definitions (examples)

| Task | Definition of done |
|---|---|
| M1.2 Snapshot | Creates a bundle; all objects hashed; read-back verified; idempotent by digest; unit + integration tests; no secret values |
| M1.5 Verify | Clean container; lockfile-only install; build; smoke; timeout; categorized errors; deterministic pass/fail; tests for each category |
| M1.6 Receipt | Schema-valid; canonical JSON; Ed25519 signature; test vector reproduced; verifier rejects mutations |
| M2.1 Action | Pinned SHA; no secrets in logs; fails job on FAIL; uploads receipt; documented inputs/outputs |
| M2.2 API | OpenAPI; auth; RLS; idempotency keys; error schema; contract tests |
| M3.4 Scheduler | Idempotent dispatch; jitter; missed-run detection; leader lock; alerts |

---

## 5. Testing gates per milestone

| Milestone | Required tests | Gate |
|---|---|---|
| M0 | Manual restore proof | 2/2 sample apps build+smoke |
| M1 | Unit + integration; secret corpus; receipt vector | PRD-AC-001/002/003/004/006 |
| M2 | CI e2e; verifier conformance; export on clean VM | PRD-AC-005/007 |
| M3 | RBAC; billing webhooks; scheduler; alerts | PRD-AC-008/009/010 |
| M4 | Pen test; cross-tenant; chaos drills; accessibility | PRD-AC-011/012 + security sign-off |

---

## 6. Staffing and responsibilities

| Role | Weeks 1–6 | Weeks 7–12 | Weeks 13–18 |
|---|---|---|---|
| Founder | Validation, design partners, spec | Billing, GTM, support | GTM, partnerships |
| Engineer 1 | Bundle, snapshot, verify | Control plane, scheduler | Security, MCP |
| Engineer 2 (hire) | — | Web console, alerts | Managed storage, GitLab |
| Designer (contract) | Wireframes | Visual polish | Docs site |

---

## 7. Risks to the plan

| Risk | Impact | Mitigation |
|---|---|---|
| Clean-run executor is harder than expected | Slip all milestones | Prototype in M0; support Docker only first |
| Detection accuracy low | Onboarding friction | Manual templates for top 5 frameworks |
| GitHub Action review delays | Distribution slip | Publish as a composite action; no Marketplace dependency |
| Secret scanner false positives | Users blocked | Allowlist with explicit confirmation + audit |
| Founder split between GTM and code | Throughput | Hire engineer earlier if funding allows |

---

## 8. Twelve-week delivery schedule

| Week | Deliverable |
|---|---|
| 1 | Spike + schemas + 2 manual restores |
| 2 | `init` + `snapshot` (local storage) |
| 3 | S3/R2 adapters + secret scan |
| 4 | `verify` local + receipt signing |
| 5 | `restore` + `--json` + exit codes |
| 6 | GitHub Action + control plane skeleton |
| 7 | Auth + receipt storage + open verifier |
| 8 | `export` + design partner onboarding |
| 9 | Web read-only + plans |
| 10 | Scheduling + alerts |
| 11 | Drift + roles + audit |
| 12 | Private beta launch (25 accounts) |

**Slip policy:** if week 4 has no working local verify, cut scope (single stack, Docker only) rather than extend the date.
