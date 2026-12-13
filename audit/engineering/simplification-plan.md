# Architectural simplification plan

## Rules

Characterize behavior before removing a path. Keep immutable migrations/evidence, safe legacy reads, security fences and regression tests. Prefer one shared implementation per invariant while preserving trust boundaries. A smaller physical line count is not sufficient evidence of improvement. No mass deletion in Phase 1.

| Candidate | Evidence / problem | Replacement and verification | Risk / order |
|---|---|---|---|
| Git per-batch commands | Rust repeats upload/register for 16 objects; quota is charged per command rather than push | One durable admitted push, bounded batches, shared ACL/quota guard and per-object evidence. 1,600-object, crash, replay and concurrent quota tests | High; admission before accounting |
| Legacy v1 mutation authorization | Key activity and public-read policy used as write authority | Shared current-resource permission at Worker and DO boundaries; retain legacy reads. Transfer/remove regression | High; no cache of authorization |
| Renewal raw SDK publication | Server stages only in RAM and calls tx.upload without durable journal/receipt verification | Persist prepared transactions/attempt markers, reuse approved provider validation and verification boundaries; block/reconcile unknown | High; contract before state machine |
| Recovery guard duplication | Special recovery commandResult assumes every mutation changes one row | Explicit cardinality semantics per mutation plus shared replay/hash checks; 0/1/2/N/concurrency/rollback tests | High; do not weaken single-row guards elsewhere |
| Provider HTTP transport | Independent unbounded renewal fetch vs bounded strict clients elsewhere | Small bounded transport/schema boundary with HTTPS/redirect/timeout rules; avoid merging boundaries that use different trust | Medium |
| Dashboard aggregate resource state | All-or-nothing Promise.all duplicates all loading/error decisions | Per-scope successful/stale/error cache, scoped retry and generation fencing; property + browser tests | Medium |
| Keyboard composition checks | Landing search checks IME; dashboard Find omits guard | Shared small composition guard where build boundaries allow; focused regression | Low |
| HOME/XDG setup | Root/CLI/browser/Rust fixtures use inconsistent environment setup | Shared isolated environment helper and explicit subprocess env; read-only outside-parent tests | Medium |
| Lint allowlist | Pass only covers 113 files | Expand safe rules over full source/test scopes, separate formatting scope if characterization shows huge unrelated churn; report actual count | Medium |
| Stale status documents | Readiness claims conflict with unconfigured ports and policy | One current capability/evidence inventory linked from historical snapshots | Low |

## Measurements

Initial code physical-line baseline: 38,773 TS/RS/MJS/Astro/CSS/SQL lines, including tests and tracked tooling. Measure additions/deletions by reviewed `git diff --numstat`, source vs tests/docs separately, and count removed/merged modules and dependencies. Cyclomatic complexity has not been measured; do not substitute line counts for it. Existing graph edges can reduce provider I/O, but incomplete historical edge metadata must fail closed or use bounded verified fallback.

## Consumer compatibility

API currently admits repository names broader than the Git helper. Existing named repositories must remain readable; a canonical contract must avoid invalidating their reads. Native writes require explicit server admission even if a local client is trusted by an operator. Provider journal records are immutable responsibility, not dead fixtures. Tests cannot be removed for runtime gains.

## Execution gates

Phase 2: Git/renewal/recovery shared correctness. Phase 3: truthful readiness/UI/config/backup. Phase 4: bounded reads, isolation, observability. Phase 5: execute only characterized deletions, compare benchmarks and full regressions, then update final inventory. Each batch records preserved behavior and any intentionally tightened unsafe contract.

## Phase 5 execution

The shared repository rule now supplies creation validation and the HTML pattern. Both helper transports use the Rust slug predicate and share JSON examples with TypeScript. Managed refs derive HEAD from current control-plane metadata. DO-only repositories retain their own HEAD because they lack a control-plane row. Historical status documents point to one capability inventory. No package or module removal is claimed for this batch. The new AppForge loading guard prevents edits before versioned fields are available.
