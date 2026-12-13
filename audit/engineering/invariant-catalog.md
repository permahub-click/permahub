# Formal invariant catalog

Snapshot: baseline main `5146f4c2d3b6a74f23a663c3bce715580be94a74`. This is a living contract and verification ledger. **No formal proof is claimed.** Executed baseline suites passed 462 root tests and 13 Rust tests; those totals do not establish every statement below. Test-source mapping means a relevant test exists; new property/model/mutant runs are recorded separately after implementation. See [architecture-map.md](architecture-map.md) for all 19 migrations and atomicity boundaries.

Verification vocabulary: Formally proven; Exhaustively verified within a bounded model; Property-tested; Fuzz-tested; Statically checked; Assumed but not verified; Refuted by counterexample. `Refuted` below is explicitly source-derived unless an executed reproduction is cited. A source counterexample is not evidence of a production exploit.

## I-AUTH-01 — Signed context and integrity

- Domain/statement: `Accept(e, context) ⇒ VerifyEd25519(e.public_key, canonical(context,e.payload),e.signature) ∧ context=(method,path,action,environment,account,key) ∧ now−300≤timestamp≤now+30`.
- Preconditions: canonical supported JSON, enrolled matching key; WebCrypto verifier correct. Postcondition: tampering any bound field cannot authorize an effect.
- Transitions: unsigned input → parsed → context/hash verified → principal checked; malformed/tampered → rejected.
- Boundary/code: untrusted browser/CLI/remote helper → Worker; [signing.ts](../../packages/shared/src/contracts/v2/signing.ts), [commands.ts](../../packages/worker/src/modules/control-plane/commands.ts).
- Concurrent/failure: account/key can change after signature verification; I-AUTH-02/03 must fence commit. Clock skew is explicitly bounded.
- Method/status: Statically checked and regression-tested by baseline shared/v2/control-plane suites; generated field-tamper/property and mutant coverage pending. Assumption: cryptographic primitive implementation.

## I-AUTH-02 — Current principal

- Statement: `Mutate(actor) ⇒ account.active ∧ key.active ∧ key.account=actor ∧ stored public key=signature public key ∧ admitted auth_version=current auth_version`.
- Preconditions: authoritative primary D1 session. Postcondition: revoked/inactive/stale actor makes zero business mutations.
- Transitions: active→revoked or active→suspended invalidates future admissions; key rotation bumps version.
- Code/boundary: [commands.ts](../../packages/worker/src/modules/control-plane/commands.ts), [identity.ts](../../packages/worker/src/modules/control-plane/identity.ts); clients and KV never own this decision.
- Concurrent/failure: revoke between planning and batch must fail SQL guard atomically; DB unavailable fails closed.
- Method/status: Statically checked; baseline control/key/legacy tests pass. Property across status/version combinations pending. External effect after an already issued irrevocable capability requires separate capability semantics.

## I-AUTH-03 — Nonce uniqueness and semantic replay

- Statement: at most one committed admission per `(key_id,nonce)`; same semantic idempotency key/hash returns same operation identity without repeating business effect; changed hash is conflict; replay reauthorizes current actor.
- Preconditions: exact canonical semantic hash; unique D1 indexes. Postcondition: fresh nonce consumed even for replay; quota/effect not double charged.
- Transitions: new→admitted, same intent/fresh nonce→replay, nonce duplicate→409, same key/different semantic hash→409.
- Code: migration0001 auth_nonces/commands; [commands.ts](../../packages/worker/src/modules/control-plane/commands.ts).
- Failure/concurrency: simultaneous duplicate insert must re-read winning command; transaction failures cannot leave nonce-only or effect-only state.
- Status: Statically checked and baseline regression-tested; property/state-machine and replay-current-status gap I-CMD-01 pending.

## I-ACL-01 — Workspace ownership and current write capability

- Statement: `Write(resource,actor) ⇒ resourcePermission(resource,actor,'write',current_state)`; storage owner binding is never an ACL grant. Viewer/removed actor cannot mutate.
- Preconditions: active actor and storage account, live project/resource/workspace, valid scope. Postcondition: storage attribution stays on immutable storage account through transfer.
- Transitions: viewer→collaborator→admin→owner obey tenure/version; transfer B→owner and A→admin; removing/demoting A to viewer removes write. **Transfer alone retains A's admin write semantics.**
- Code/boundary: [policy.ts](../../packages/worker/src/modules/access/policy.ts), [domain.ts](../../packages/worker/src/modules/access/domain.ts), migration0018.
- Concurrent/failure: membership/ownership/deletion races during planning are guarded inside batch; metadata query reauthorization at release boundary.
- Status: baseline access-control regressions pass for v2. Legacy v1 baseline counterexample and local regression evidence in I-GIT-03; generalized role/tenure generators pending.

## I-ACL-02 — Lifecycle tombstones and budgets

- Statement: deleted resources are unavailable to ordinary access; restore only within persisted deadline; restore/membership churn cannot reset delete cooldowns or revive unrelated tombstones.
- Preconditions: server database time, authorized owner/admin, matching scope/version. Postcondition: no physical immutable-generation deletion.
- Transitions: live→deleted→restored within window; expired restore→reject. Admin delete limited by actor/workspace25h; owner1h.
- Code: access/domain.ts, policy.ts; migration0018. Boundary: client clock/roles untrusted.
- Concurrency/failure: two deletes share budget; partial batch must rollback all tombstones/budgets.
- Status: baseline 17 access tests pass; property/model coverage pending, no exhaustive proof.

## I-GIT-01 — Admission precedes provider writes

- Statement: `UploaderCalls(push)>0 ⇒ Validate ∧ Authenticate ∧ current WriteACL ∧ native gate ∧ durable quota reservation`; denied/stale/viewer/exhausted/gate-disabled push has exactly0 uploads.
- Preconditions: managed authenticated repository, operation-bound object descriptor set. Postcondition: admitted reserve→upload→verify→register→commit, tracked unknown liability.
- Code/boundary: [main.rs](../../packages/git-helper/src/main.rs), [git-auth.ts](../../packages/cli/src/git-auth.ts), Worker admission/DO register.
- Concurrent/failure: crash after each fence, TTL, duplicate/resumed push, revocation after admission; unknown upload must not mint new operation or blindly retry.
- Status: Baseline refuted. Regression-tested with the real helper and signed CLI against local D1/DO and a counting fake uploader. Quota denial made zero calls. The test provider requires an attempted claim for every call. Authority is measured at the permit boundary. A local uploader outside this client cannot be controlled by D1. PH-GIT-001/PH-SEC-001.

## I-GIT-02 — Exactly-once Git accounting and push quota

- Statement: each verified native object association has one canonical owned attribution; duplicate/replay does not double-charge; `Σverified + Σdistinct outstanding liabilities ≤ approved capacity`; a single bounded1600-object push consumes operation-level write allowance independent of16-object batching.
- Preconditions: object descriptor SHA/type/size bound to reservation, verified receipt/readback, original immutable mapping semantics. Postconditions: no v1/native bypass; partial publication liability remains tracked.
- Code: coordinators.ts validateMappings/register; quota.ts; migration0020 extends the 0016 view. Do not sum overlapping view and meter totals.
- Boundary/scenarios: D1 reservation and catalog DO separate; cross-account/shared SHA and storage-account transfer semantics must be explicit; concurrent reservation SQL fence.
- Status: Baseline refuted. Property-tested on D1 with 24 deterministic runs of the byte model. The connected 1,600-object fixture completed all 100 batches at 99/100 daily commands, settled one receipt, and denied the next command. PH-GIT-002/005/SEC-002.

## I-GIT-03 — Legacy current ACL

- Statement: legacy managed refs mutation requires current resource write permission of authenticated actor in addition to active key. After transfer+remove former owner denied; new owner succeeds through own credential.
- Preconditions: resolve canonical legacy owner→repository→bucket→workspace; unmanaged historical reads remain compatible.
- Transitions: prior owner A/admin→removed/viewer cannot update/delete refs; B owner authorized. Public visibility changes only read access.
- Code: index.ts v1 refs; coordinators.ts authorize; identity.ts only key check; policy.ts.
- Concurrency: recheck immediately before DO commit; D1+DO not atomic, requiring documented reservation authority semantics rather than a distributed-proof claim.
- Status: Baseline refuted. Public repository transfer regression checks raw v1 owner-only writes. A retains admin authority through account-scoped v2 until removal. The old raw credential is denied immediately on transfer. New owner B succeeds via v2. PH-GIT-003/SEC-003.

## I-GIT-04 — Public reachability and bounded reads

- Statement: returned object is reachable from a currently public/live authorized repository graph; private sibling/orphan/foreign object never leaks. All requested SHAs/owners/repos share finite object/byte/DO-work budget and duplicate SHA checks are deduplicated.
- Preconditions: content hash/edges verified at registration; historical missing edges require verified bounded fallback. Postconditions: no authorization-sensitive cache persists beyond request without invalidation.
- Code: access/legacy-read.ts; index.ts public lookup; catalog object_edges/repository_objects.
- Scenarios: repeated256 SHA, many owners/repos, shared objects, cycles, oversized blobs, target before/after private sibling, visibility revoke during read.
- Status: confidentiality baseline Git tests pass; **bounded amplification invariant refuted by source** per-traversal budgets reset for every SHA/repo. Source80MiB sibling workload crosses64MiB. Metadata traversal benchmark/property planned PH-GIT-004/SEC-005.

## I-GIT-05 — Ref CAS, symbolic HEAD and transport names

- Statement: ref mutation applies all old-SHA CAS updates or none; same operation receipt immutable. Symbolic HEAD is remote default_branch, unaffected by local feature/tag push; every accepted repository name can be represented by supported clone transport.
- Preconditions: valid refs, registered complete repository closure, expected old SHAs. Postcondition: projection failure does not lose authoritative commit receipt.
- Code: coordinators.ts RepoCoordinator; products/contracts.ts; shared NAME_RE; Rust Remote/push; handles.ts.
- Scenarios: concurrent branch pushes, tag update, delete default branch, empty remote, branch rename, mixed case1..100 chars,Unicode,reserved names, legacy consumers.
- Phase 5 status — managed HEAD tested through empty, default, feature, tag and remote default change with local Git and D1. PH-GIT-006/007 have bounded regression evidence. Both Rust transports exercise 21 examples and TypeScript checks 400 generated strings. DO-only legacy refs have no D1 default.

## I-STORE-01 — Lifetime immutable storage attribution

- Statement: for every verified generation g, exactly one generation attribution `bytes(g)=Σregistered_path_size(g)` persists regardless of active pointer or rollback retention. Distinct verified generations accumulate lifetime storage. Shared locator/digest does not erase generation charge.
- Preconditions: immutable verified generation/contents; storage-account ownership chain. Postcondition: eight60MiB generations=480MiB, active content may remain60MiB; no automatic retirement.
- Transitions: preparing→verified retains attribution; failed-before-verified may release only proven never-published liability; provisional renewal replaced only by its own registered successor.
- Code: migrations0002/0016, quota.ts, storage-attribution tests.
- Failure/concurrency: retries/parallel renewals cannot add duplicate generation or remove another generation. Unknown provider liability retained.
- Status: Statically checked; baseline14 attribution tests pass; generated lifetime/retention model pending. PH-DATA-003 is **intentional policy**, not permission to retire history.

## I-QUOTA-01 — Atomic reservations and settlement

- Statement: `used≥0 ∧ reserved≥0 ∧ used+reserved≤limit`; reserve guarded in same batch as command; unique settlement receipt applies at most once and `0≤consumed≤amount`; unknown external outcome cannot imply refund.
- Preconditions: approved versioned meter policy, safe integers, current account authorization. Postcondition: failed guard rolls back command/reservation/counter/audit/outbox together.
- Transitions: absent→held→settled or held→released with consumed0; terminal no repeat settlement.
- Code: commands.ts prepareReservation/settleReservation; quota.ts; migration0001/0009/0013.
- Scenarios: parallel accounts/global ceilings, stale policy, rollback, repeated settlement, timeout, attempted-but-unconfirmed mutation.
- Status: baseline quota/D1 parity tests pass; property/state-machine tests and Git extension pending. Read-only fixture proof does not establish external billing.

## I-RENEW-01 — Exact renewal contract

- Statement: prepare/publish validate all required and only allowed fields; boundary converts bare control-plane SHA256 to exactly one provider-prefixed representation and back; complete path/hash/size set is unchanged except fresh locators.
- Preconditions: source verified generation, approved native gateway/publisher. Postcondition: manifest binds sorted complete content; unknown/missing/invalid digest rejected before sign/upload.
- Code: renewal-port.ts, providers/renewal-server.ts, validation.ts.
- Scenarios: missing/extra/nested unknown fields, duplicate paths, wrong sizes/digests, malformed response, bad auth/oversize/timeouts/redirects.
- Status: **Refuted by source** record(body,[]) rejects every field; bare digest sent to prefixed parser. PH-FUNC-002/003. HTTP loopback with fake SDK planned.

## I-RENEW-02 — Durable publication and reconciliation

- Statement: before each provider effect, durable operation records exact signed transaction identity and policy; no ambiguous operation automatically re-signs/re-uploads. Every due active generation is either retryable before effect, leased in progress, verified successor, or explicit unknown/manual-attention with next action.
- Preconditions: durable journal, stable provider idempotency, explicit retry-safe vs attempted phase. Postcondition: crash never silently loses active generation from scheduler; publication verified before atomic pointer CAS.
- Code: reconciliation.ts renewStorageGenerations; migration0006; renewal-server.ts; NativeIrysStorage/FileWriteJournal.
- Transitions: due→claimed/prepared→publishing→verified; pre-effect failure→retry after backoff; attempted timeout/crash→unknown→read-only reconciliation/manual attention.
- Scenarios: every prepare/publish/persistence boundary, lost ack, lease loss, policy/account revoke, pointer changes, concurrent schedulers, process restart.
- Status: **Refuted by source** all existing jobs excluded forever; no lease/next_run; publisher RAM-only stage, direct upload with id-only receipt check bypasses journal/price/balance/signature protections. Additional discovered defect. Unknown no-resubmit baseline test passes for current one-shot scheduler, not recovery liveness.

## I-RECOVERY-01 — Complete owner-key replacement

- Statement: finalize for any valid active-owner set O atomically revokes all O, activates enrolled recovery key exactly once, increments auth_version once, finalizes pending request and removes recovery policy. All changes rollback if any precondition changes.
- Preconditions: independent enrolled recovery key, matching account/version, expired14-day timelock, required admin review, no conflicting pending recovery. Zero active old owners is explicitly a state requiring chosen safe policy; it must not accidentally depend on `changes()==1`.
- Code: recovery.ts commandResult/finalize; migration0012; account_keys uniqueness.
- Scenarios: |O|=0/1/2/N; concurrent finalize/key enrollment, duplicate same/different intent, nonce replay, forced failure after revoke, signature replay after recovery key active.
- Status: **Refuted by source** update all owner keys guarded `changes()=1` fails N>1. Baseline single-owner3 tests pass; multi-key/replay/property coverage pending PH-DATA-002/SEC-004.

## I-PROVIDER-01 — Evidence before success and strict transport

- Statement: `ready/verified/deployed/published ⇒ required immutable correlated evidence`; missing config returns explicit unavailable/policy status; unknown never treated as success. Bearer credentials sent only to configured HTTPS origin, no redirects, bounded deadline/body/schema and sanitized errors.
- Preconditions: trusted provider owner/config/policy/receipt keys/signer; port presence is not live evidence. Postcondition: no credential in logs/redirect/exception.
- Code: products/runtime.ts/readback.ts; builds/client/provenance/registry; providers/storage/akash; renewal-port.
- Scenarios: forged receipt, wrong network/key/content, redirect, timeout, oversized streaming response, malformed JSON,503, missing provider.
- Status: standard native/build clients statically checked and baseline contract-tested; **renewal transport and publisher receipt guarantee refuted by source**. Actual provider health/availability assumed unverified. PH-FUNC-001/SEC-007.

## I-BUILD-01 — Build lifecycle and trusted readiness

- Statement: immutable source/config/policy hashes bind one operation; phases do not regress; terminal cancellation cannot become ready; ready requires correlated signed provenance and exact registry digest/bytes. No user source runs in Worker.
- Preconditions: current project ACL, finite approved policy, trusted verifier/builder/publisher/registry, valid lease. Postcondition: stale callback/sequence/hash rejected, unknown submit queried without resubmit.
- Code: builds/domain/delivery/ports; migrations0004/0010/0015; packages/builds.
- Scenarios: revoke after admission, cancel vs complete, lost submit ack, stale observation, registry tampering, logs secrets across pagination.
- Status: baseline24 Worker build tests and package tests pass; generated transition/model coverage pending. Runtime default pipeline unconfigured; live readiness absent.

## I-APP-01 — Scoped backup current ACL and replay

- Statement: immediately before first publication backup actor still has write ACL to current app; stale authorization cannot spend. Publication identity stable; attempted phase reconciles only; async replay returns current terminal command state.
- Preconditions: verified immutable release references, scoped metadata document size/hash, held reservation, valid lease. Postcondition: no arbitrary user bytes or new effects during reconciliation.
- Code: forge-backup.ts; commands.ts replayCommand; builds/delivery contains comparable project ACL fence.
- Scenarios: remove membership after admission/before claim, concurrent dispatch, lost ack, accepted→succeeded/failed replay.
- Status: **Refuted by source** actor auth checked without resource ACL; result JSON accepted remains after status succeeded. Conditional port path exists; default backup unconfigured. PH-APP-001/002.

## I-SCHED-01 — Lease fencing, fairness and observability

- Statement: only current lease owner/version acknowledges work; every due item eventually considered under finite arrival assumptions; each skip/retry/failure/unknown/completion/manual-attention observable; immutable evidence never silently dropped to manage growth.
- Preconditions: bounded polls and authoritative current clock, backlog policy. Postcondition: failed cleanup retains retry responsibility; expired desired workloads stop; no starvation of IDs>first25.
- Code: consumers.ts/delivery.ts; index.ts scheduled; reconciliation.ts trusted observations; migration0003/0014.
- Scenarios: stale lease after long network call, duplicate worker, more25 workloads multi-day, unavailable adapters, append-only journal growth, cleanup failure.
- Status: lease baseline tests pass; **fairness/observability refuted by source** fixed ORDER BY id LIMIT25, ignored skipped/results and silent cleanup catch. Retention policy unapproved; preserve evidence pending export/compaction design. PH-REL-005/006.

## I-DEVICE-01 — Bounded bootstrap authorization

- Statement: pending device count is globally bounded as well as per identity/IP; expiry cleanup cannot delete active authorization; retries reuse same device intent; verified WorkOS immutable identity is never merged by email alone.
- Preconditions: atomic admission/cap, possession proof, exact origin/state/PKCE/cookie policy. Postcondition: distributed keys/IP cannot cause unbounded unexpired pending rows.
- Code: account-auth/service.ts/index.ts/protocol.ts; migration0017.
- Scenarios: unique keys/client nonces/IPs, races at global cap, expired pending cleanup, OAuth lost response, malicious same-email provider identity.
- Status: identity/PKCE regression baseline tests pass; global cap **Assumed but not verified / potential gap** until executable Sybil fixture establishes counterexample. PH-SEC-006.

## I-UI-01 — Partial resource state and scope isolation

- Statement: any successful scope result remains visible if another scope fails; stale previously successful rows persist after refresh failure; empty state shown iff all relevant scopes confirmed empty; stale responses from a former workspace never enter current scope.
- Preconditions: per-scope versioned identity and abort fencing; server ACL still authoritative. Postcondition: retry only failed scope, distinguish unavailable/empty/loading.
- Code: dashboard.ts refreshResources; workspace/products state; v2-api.ts.
- Scenarios:503/timeout/malformed response, multiple failures, refresh race, workspace switch, stale data, retry success.
- Status: **Refuted by source** Promise.all commits only after all queries succeed. Existing browser audit observed0 resources; current property/browser fault tests pending PH-UX-002.

## I-UI-02 — Mobile/keyboard/focus/composition/persistence

- Statement: Account/Workspace reachable at320/390/768/1199/1200; dialogs contain/restore focus; review checkbox is in keyboard order and error-associated; row mutations retain semantic focus/labels; composing Enter never navigates; key persistence copy matches actual IndexedDB vs imported memory-only behavior.
- Preconditions: existing Astro frame/dialogs, browser event semantics and nonexportable key. Postcondition: touch targets/focus/ARIA and error recovery preserve user work.
- Code: AppShell/GuidedWorkflows/LandingPage; navigation/dashboard/references/account-auth scripts; global tokens.
- Scenarios: two workspaces, Escape, first/middle/last row removal, star sort/filter rerender, synthetic isComposing/keyCode229, sign-in timeout503/retry, reload/forget/import.
- Status: source and previous audit counterexamples PH-UX-001/003..008; current baseline E2E rerun in progress. Physical IME/AT/touch/visual coverage explicitly unverified; automated pass cannot certify full WCAG.

## I-CLI-01 — Safe local boundaries and isolation

- Statement: helper never exposes API private seed, invokes fixed executable/argv without shell; API endpoint constrained HTTPS or explicit loopback; provider config absent from test subprocesses; HOME/XDG config/cache/data/state writes remain fixture-scoped.
- Preconditions: trusted local OS process/owned private files; input/stdout bounded; temporary cleanup verifies resolved path.
- Code: Rust cli_helper/Api; CLI keys/control/git-auth/upload; scripts/test/test-isolation/cli-lifecycle.
- Scenarios: encrypted key wrong passphrase, malicious oversized stdout, inherited provider capability, read-only parent, symlink cleanup/outside writes.
- Status: baseline key/CLI/Rust tests pass; **XDG isolation invariant refuted by source** lifecycle inherits XDG, outer isolation required for baseline. Host-wide Rust test isolation and outside-write property pending PH-REL-002.

## I-DEPLOY-01 — Configuration and supply-chain gate

- Statement: deployment command refuses missing CONTROL_DB/environment/cron/required enabled-feature bindings and secret declarations; static config pass never implies live readiness. CI actions immutable full SHA with read-only least privilege.
- Preconditions: target profile explicitly selected, binding manifests/secret requirements known. Postcondition: no accidental default production deployment with incomplete control plane.
- Code: worker package deploy command, wrangler profiles, .github/workflows/validate.yml.
- Scenarios: missing DB/env/cron/secret, local config masquerading production, mutable action tags, incompatible dependency upgrade.
- Phase 5 status — preflight rejected the unconfigured production profile. Workflow policy and its negative fixtures passed locally (PH-REL-004, PH-SEC-008). The historical dependency audit exited nonzero. PH-SEC-009 remains open.

## Proof ledger and next verification

No theorem prover or exhaustive model checker has been run. Current evidence consists of source analysis, actual local baseline suites and source-derived counterexamples. Property-based testing with reproducible seed/shrinking and bounded state models must be added before promoting those methods. For each fix, reproduce the old behavior through a mutant/retained historical logic or record why historical code is unavailable; do not test a model disconnected from production implementation and label it proof.

Cross-store pre-effect revocation requires a specified admission/capability linearization point. D1 plus DO plus local publisher plus provider cannot become one atomic transaction by adding extra reads. Exact-once business effects must use durable operation identity, provider idempotency/evidence and conservative unknown handling; exactly-once network delivery is not assumed.

## Phase 2 current evidence superseding the baseline statuses above

| Invariant | Current method and result | Limits |
|---|---|---|
| I-RECOVERY-01 | Property-tested on D1 at a865a23. Exact owner IDs and cardinality, 0–16 active owners, equal-cardinality replacement, replay and concurrency. All 19 SQL boundary interruptions covered. | Generated state space and local D1 only. |
| I-RENEW-01 | Property-tested. Seed 5146, 64 unknown field cases. Worker-to-publisher HTTP loopback passed. | Local SDK fixture. |
| I-RENEW-02 | Property and integration tested. Migration 0021, publisher SQLite restart, lost reply, partial receipt, concurrent claims, bounded retries and read-only recovery. | No automatic upload after an ambiguous outcome. Missing evidence may require human reconciliation. |
| I-PROVIDER-01 | Renewal transport and receipt handling exercised with local success and negative cases. | Other ports and live operation remain unverified. |
| I-QUOTA-01 and lifetime attribution | Generated renewal budget cases and eight concurrent renewal polls on a 60 MiB fixture. Seven successors produced exactly 480 MiB total including the source. The next publication was denied. | Simulated byte counts, no live transactions. Git accounting has a separate verification scope. |


## I-GIT-06 — Ref decision survives a lost reply

- Statement. Once the repository DO records a ref compare-and-set rejection for an operation, no replay of that operation may mutate refs, even if current refs later return to the old hashes. A status query must never start a commit.
- Preconditions. An admitted operation has completed registration. D1 holds immutable ref intent. The repository DO serializes comparison and decision with its local transaction.
- Postconditions. The DO records one decision per operation bound to the intent hash. Reconciliation projects matching positive receipts or the recorded rejection to D1. Storage bytes remain attributed after a rejected ref update.
- Failure. A response can be lost between the DO and D1. Without a durable decision, a conflict left D1 in `committing` and the client could try the comparison again. A missing decision now leaves status pending. No synthetic success is produced.
- Verification. Regression-tested with a competing push, deletion, and simulated lost D1 projection. The test first observed `committing` instead of `failed`. A separate lost-success test reads the DO receipt under the signed status action with the upload gate off. See `git-push.test.ts`, `RepoCoordinator` and `git-push/router.ts`. Other permanent validation failures and unavailable authority can still require manual intervention.

## Phase 4 evidence update

The earlier source counterexamples document the baseline. The following later observations supersede their implementation status within the tested scope. See [Phase 4 verification](phase-4-p2-report.md) and [browser integration](phase-3-p1-report.md).

| Invariant | Later evidence | Boundary |
| --- | --- | --- |
| I-GIT-04 | Shared request counters, deduplicated hashes, scoped metadata lookup and verified traversal. Local tests cover private and deleted siblings, 256 repeated hashes, shared refs, a 4,097-node queue and 80 MiB of sibling metadata. | No edge deployment or proof across concurrent ACL and DO updates. |
| I-SCHED-01 | A versioned cursor scans 51 eligible rows in three bounded pages per simulated day. Events expose skips, failures, attention and backlog. | Finite stable inputs, completed calls, no retention deletion. |
| I-DEVICE-01 | Two local starts contend for one remaining slot. Expiry releases it before cleanup. The shared window resets independently of keys. | Limits are per D1 database. Real traffic and availability during bursts are unverified. |
| I-UI-01 and I-UI-02 | Isolated dashboard, keyboard journeys and authorization recovery passed on Chromium in the previous batch. | No physical IME or assistive device test. |
| I-CLI-01 | CLI lifecycle with read-only inherited paths and explicit child XDG assertions passed. | No host-wide write trace. |
| I-DEPLOY-01 | Production preflight blocks all 511 incomplete subsets of nine required profile sections and rejects invalid rate limiter configuration. | Live bindings and the separate supply chain work remain unverified. |
