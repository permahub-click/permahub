# REMEDIATION-ROADMAP — Lộ trình khắc phục

## P0 — Data/provider correctness

| Task | Findings | Expected outcome | Dependencies | Complexity | Regression risk | Verification |
|---|---|---|---|---|---|---|
| R0.1 Renewal contract/digest | PH-FUNC-002,003 | Prepare/publish chạy được với canonical digest | Publisher API owner, digest decision | M | Medium | Loopback valid/unknown/auth/oversize plus Worker integration |
| R0.2 Git pre-admission | PH-GIT-001 | Denied/quota/stale push zero provider effects | Staging/reservation design | L | High | Fake uploader, crash after stage, cleanup/TTL |
| R0.3 Git accounting | PH-GIT-002,005 | Native/v1 objects counted once in storage/daily quota | R0.2, schema design | L | High | duplicate SHA, 1,600 closure, rollback, exhaustion |
| R0.4 Legacy ACL fence | PH-GIT-003 | Removed former owner cannot mutate refs | ACL transfer semantics | M | High | transfer/remove/A refs denied/B allowed |
| R0.5 Recovery multi-key | PH-DATA-002 | Finalize works for 0/1/n active owner keys | Recovery policy | M | Medium | D1 two-key and concurrent tests |
| R0.6 Renewal reconcile | PH-DATA-001 | Failed/prepared/unknown resume or manual attention | R0.1, provider idempotency | L | High | crash at each fence, restart, no duplicate publish |

## P1 — Production blockers

| Task | Findings | Expected outcome | Dependencies | Complexity | Regression risk | Verification |
|---|---|---|---|---|---|---|
| R1.1 Provider gates | PH-FUNC-001 | Irys/publisher/builder/registry/Akash have owners, policy and secrets | Approval, sandbox resources | XL | High | Non-production live lifecycle/fault matrix |
| R1.2 Renewal/storage lifecycle | PH-DATA-003 | Retention policy matches quota semantics | Product policy | L | Medium | repeated renewals and retirement/attribution tests |
| R1.3 Mobile account access | PH-UX-001 | Account/workspace controls at <1200px | Mobile dialog design | M | Medium | 2 workspace keyboard/touch matrix |
| R1.4 Partial resource loading | PH-UX-002 | Successful scopes stay visible; stale/error explicit | Resource state model | M | Medium | one-query 503/timeout/retry |
| R1.5 Deployment config gate | PH-REL-004 | Production deploy cannot omit D1/env/cron | Cloudflare resource review | M | High | static config lint, dry-run, DB/cron smoke |
| R1.6 Backup ACL/replay | PH-APP-001,002 | Current permission and terminal result on replay | Backup port semantics | M | High | remove member after admission, accepted→succeeded replay |

## P2 — UX/reliability/security

| Task | Findings | Expected outcome | Dependencies | Complexity | Regression risk | Verification |
|---|---|---|---|---|---|---|
| R2.1 Focus/ARIA/IME | PH-UX-004,005,006,007 | Focus/order/names/composition correct | Shared focus utility | M | Medium | keyboard, accessibility tree, physical IME |
| R2.2 Network recovery copy | PH-UX-008 | Transport errors actionable and retry-safe | Error taxonomy | S | Low | abort/timeout/503/credentials fixtures |
| R2.3 XDG isolation | PH-REL-002 | HOME/XDG/cache all fixture-scoped | CI runner | S | Low | read-only parent config |
| R2.4 Format and web units | PH-REL-001,003 | CI format green and web unit tests run | CI scripts | S | Low | root count and CI artifact |
| R2.5 Public Git abuse budget | PH-SEC-005 | Request-wide dedup/bytes/rate limits | Edge/API owner | M | Medium | repeated 256 SHA load |
| R2.6 Device cap | PH-SEC-006 | Pending auth growth bounded | WAF/metrics | M | Medium | unique keys/IPs, cleanup |
| R2.7 Observation retention | PH-REL-006 | Journal/outbox growth bounded | Retention/compliance | M | High | multi-day synthetic ticks |

## P3 — Docs/supply chain/long-term

| Task | Findings | Expected outcome | Dependencies | Complexity | Regression risk | Verification |
|---|---|---|---|---|---|---|
| R3.1 Truthful docs | PH-DOC-001,002,003,PH-GIT-007 | README/status/architecture/contracts match HEAD and policy | Product approval | S | Low | docs link/build and current-state table |
| R3.2 Pin actions | PH-SEC-008 | Full SHA refs and update process | Security policy | S | Low | CI policy lint |
| R3.3 SBOM/advisory | PH-SEC-009 | Installed versions mapped and upgraded | Compatibility review | M | Medium | audit/SBOM/build/E2E |
| R3.4 Git protocol contract | PH-GIT-006,007 | Names/default branch consistent across API/helper/server | Git protocol design | M | Medium | branch/name push/clone matrix |

## Dependency graph

R0.1 → R0.6 → R1.1. R0.2 → R0.3. R0.4 and R0.5 can run in parallel. R1.1 depends on R1.5 and policy provenance. R1.2 depends on product decision. R2.* can begin without provider work. R3.1 should follow R0/R1 decisions. No provider enablement before P0 and deployment gate.

## Definition of done

- Every provider effect has pre-effect authorization/quota fence and durable reconciliation.
- Unknown outcomes never silently retry or become success.
- Every UI operation has loading, partial failure, empty, permission, retry and keyboard/focus behavior.
- Clean checkout with isolated HOME/XDG/cache passes format, typecheck, tests, builds and browser suites.
- Numeric policy has approval identity/version/hash/time or returns POLICY_UNCONFIGURED.
- Docs identify exact commit/config/provider limits and do not promise unconfigured capabilities.
