# Feature Matrix

**Priorities:** P0 = required for the core value proposition; P1 = important, not launch-blocking; P2 = future; OUT = explicitly excluded.
**Releases:** MVP (alpha/private beta), V1 (public beta/GA), V1.5, V2.

| # | Capability | Priority | Release | Requirement | Notes |
|---|---|---|---|---|---|
| 1 | Stack detection + `permahub.yaml` manifest | P0 | MVP | PRD-FR-001/002 | Two stacks: Node/Bun+Postgres, Python+Postgres |
| 2 | Content-addressed snapshot bundle | P0 | MVP | PRD-FR-003 | Git bundle + working tree + LFS + submodules + lockfiles + recipe + env schema; derived completeness/exclusions (ADR-0014) |
| 3 | BYO S3-compatible storage | P0 | MVP | PRD-FR-004 | R2/S3 tested first |
| 4 | Managed storage (US/EU) | P1 | V1 | PRD-FR-004 | Convenience; pass-through pricing |
| 5 | Secret scanning + block | P0 | MVP | PRD-FR-005 | High-confidence patterns only; no values uploaded |
| 6 | Clean-environment restore | P0 | MVP | PRD-FR-006 | Docker/Podman local; CI runner |
| 7 | Verify in customer CI (GitHub Action) | P0 | MVP | PRD-FR-007/015 | Core distribution and cost strategy |
| 8 | Attested rebuild record (receipt v2) | P0 | MVP | PRD-FR-008 | Ed25519 over canonical bytes; explicit `trust_model`; `verified`/`partial`/`failed` (ADR-0010) |
| 9 | Scheduled verification | P0 | V1 | PRD-FR-009 | Default weekly; dispatched and observed, with `missed` detection; no queue (ADR-0013) |
| 10 | Drift detection / diff | P1 | V1 | PRD-FR-010 | Dependency/env/build input diffs |
| 11 | `restore` command | P0 | MVP | PRD-FR-011 | Non-destructive default |
| 12 | Handover export | P0 | V1 | PRD-FR-012 | Account-free rebuild |
| 13 | `--json` + exit codes | P0 | MVP | PRD-FR-013 | Agent/CI contract |
| 14 | MCP server (read + verify) | P1 | V1 | PRD-FR-014 | Destructive ops excluded |
| 15 | GitHub Action | P0 | MVP | PRD-FR-015 | Marketplace listing |
| 16 | GitLab CI component | P1 | V1.5 | PRD-FR-015 | After GitHub validation |
| 17 | Roles (owner/member/viewer) | P1 | V1 | PRD-FR-016 | Simple RBAC |
| 18 | Audit log | P1 | V1 | PRD-FR-017 | 12-month retention |
| 19 | Plans/entitlements | P1 | V1 | PRD-FR-018 | Merchant of record |
| 20 | Receipt history/retention | P1 | V1 | PRD-FR-019 | 7 days free; 12 months paid |
| 21 | Alerts (email/Slack/webhook) | P1 | V1 | PRD-FR-020 | `dispatch_failed`, `missed`, `observed_failed`, `observed_partial`, recovery, drift |
| 22 | Open verifier + schema + vectors | P1 | V1 | PRD-FR-021 | Trust differentiator; Apache-2.0 separate package (ADR-0011) |
| 23 | Deletion/retention policy | P0 | MVP | PRD-FR-022 | 30-day managed deletion |
| 24 | Support status badges | P0 | MVP | PRD-FR-023 | supported/partial/unsupported + snapshot completeness + receipt outcome |
| 25 | Scoped/agent tokens | P1 | V1 | PRD-FR-024 | Read-only by default |
| 26 | Web dashboard (status/receipts) | P1 | V1 | — | Secondary surface; no primary workflows |
| 27 | Slack app | P2 | V1.5 | — | Beyond webhook |
| 28 | Multi-service compose verification | P1 | V1.5 | — | App + DB + cache |
| 29 | Non-Git (tar) projects | P2 | V1.5 | — | Warning + no commit SHA |
| 30 | Client-side encryption (age) | P1 | V1.5 | PRD-NFR-006 | Opt-in, keys never uploaded |
| 31 | SSO/SCIM | P2 | V2 | — | Enterprise |
| 32 | Audit export / compliance reports | P2 | V2 | — | Auditor-facing |
| 33 | Self-hosted verifier | P2 | V2 | — | Enterprise/air-gap |
| 34 | Multi-region managed storage | P2 | V2 | PRD-NFR-015 | Data residency |
| 35 | Infra state capture (Terraform/K8s manifests) | P2 | V2 | — | Live-state DR still OUT |
| 36 | Public receipt badges | P2 | V1.5 | — | Growth loop |
| 37 | Stack recipe marketplace | P2 | V2 | — | Community contribution |
| 38 | Usage-based verification metering | OUT | — | — | Keep plans simple |
| 39 | Git hosting / PR review | OUT | — | — | Integrate instead |
| 40 | Artifact registry / package proxy | OUT | — | — | Integrate instead |
| 41 | Permanent public static hosting | OUT | — | — | Legacy demo only |
| 42 | FlashNS custom TLDs / DNS resolver | OUT | — | — | Decommission from product |
| 43 | Decentralized compute (Aleph) | OUT | — | — | Not validated |
| 44 | Crypto/token payments | OUT | — | — | Merchant of record only |
| 45 | Live Kubernetes/DB failover DR | OUT | — | — | Different category |
| 46 | LLM in snapshot/restore/verify path | OUT | — | — | Deterministic core only |
| 47 | "Permanent/immutable" marketing claims | OUT | — | — | Legal + positioning risk |
| 48 | Blockchain / permanent-ledger anchoring | OUT | — | — | Deferred; transparency log preferred if ever required (ADR-0012) |

---

## Build-vs-buy decisions

| Capability | Decision | Rationale |
|---|---|---|
| Container runtime | Buy/integrate (Docker/Podman; CI runners) | No fleet; customer infrastructure |
| Signing | Build on Ed25519 + Sigstore compatibility | Standard primitives; no custom crypto |
| Storage | Integrate S3-compatible APIs | Commodity; BYO preferred |
| CI | Integrate GitHub Actions/GitLab CI | Customers already run there |
| Auth | Buy (managed identity/merchant of record) | Avoid building auth/security from scratch for v1 |
| Billing | Buy (merchant of record) | Global tax/VAT |
| Receipt schema | Build + publish | Core IP and trust surface |
| Stack detection | Build | Differentiating recipe knowledge |
| Support/observability | Buy (Sentry-style) | Not core |

---

## MVP cut line (what "no" means)

The MVP ships **only** items 1–9, 11–15, 23–24. Everything else waits. If a feature does not increase the probability that a design partner reaches a `verified` outcome and pays, it is not in the MVP.
