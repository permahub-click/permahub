# Recovery authority remediation batch

Findings: **PH-DATA-002** and **PH-SEC-004**. Scope: recovery implementation and a new Worker/D1 property/integration test file only. No schema/migration/manifest changes, commits, provider effects, deployment or real keys. Existing recovery tests were preserved.

## Root cause and corrected semantics

[Recovery finalization](../../packages/worker/src/modules/control-plane/recovery.ts) updated every active owner key but its generic mutation helper required `changes()=1`. Multiple active owner keys are legitimate after enrollment/addition, so the entire transaction rolled back. Zero old active keys also could not recover despite an independently enrolled recovery key and a mature approved request.

The replacement captures the exact ordered set of active owner key IDs. Transaction guards require the set and its cardinality to remain unchanged. The revocation guard requires `changes()=captured cardinality`, including zero. Key activation, account auth-version increment, pending request finalization and policy removal still require exactly one row each. This preserves fail-closed CAS behavior rather than weakening every mutation guard.

Preconditions: active account at the signed expected auth version; signed independent enrolled recovery key still revoked; policy/key/request bindings match the same account; pending request's time lock matured; administrator review present when required; exact old-owner set unchanged since planning.

Postconditions: every captured old active owner is revoked; exactly the enrolled recovery key is active; previously revoked keys keep their historical revocation timestamps; auth version increments once; exactly one request becomes finalized; its single-use policy is removed; command, nonce, audit and outbox are written atomically. Any SQL failure rolls every recovery mutation back.

Administrator review now references the enrolled recovery key for command/nonce foreign keys rather than requiring an old active owner. The actual signed envelope remains unchanged for semantic hashing; the audit actor remains `admin:<configured public key>`. The independently configured administrator signature and request/account version guards remain required. This also permits the explicitly tested flagged zero-owner case.

## Replay and concurrency contract

Recovery's existing payload has no independent idempotency field: **the signed nonce is its idempotency key**.

- Same account/action/nonce and identical semantic request return the original finalized operation, including after policy removal. This is a read of a committed result, never a second finalization.
- The same nonce with altered expected version/actor/content fails `IDEMPOTENCY_CONFLICT`.
- A nonce consumed by another operation fails `NONCE_REPLAY` and creates no partial state.
- A fresh nonce is a new attempt; it does not replay a consumed recovery policy. After successful finalize it is rejected. Clients can use the normal signed operation query for durable status.
- The original envelope still must satisfy the normal signature timestamp window. Exact signed replay is not an unbounded-expiry capability.
- Finalized replay requires the recovered key and account to remain active. Suspension or key revocation prevents disclosure through this replay path.
- Concurrent identical attempts return the same committed operation. Concurrent distinct attempts admit at most one finalization.

Replay is checked before the removed policy lookup, rechecked when policy/key/request reads lose a finalize race, and checked again after a transaction conflict. Hash matching prevents the previous catch-path behavior from returning a result for changed semantic content.

## Verification evidence

All successful test commands used local Cloudflare Worker/D1 runtime fixtures with `env -i`, isolated temporary HOME, `XDG_CONFIG_HOME`, `XDG_CACHE_HOME`, `XDG_DATA_HOME`, `CI=true` and `WRANGLER_SEND_METRICS=false`. No inherited provider credentials/configuration were passed. Tests exercise the real recovery HTTP router, real SQL batches and tracked migrations; only boundary scheduling/fault injection wraps the batch transport.

| Command / check | Observed result |
|---|---|
| `bun run --cwd packages/worker test test/recovery.test.ts test/recovery-property.test.ts` (initial) | PASS, 2 files, 10 tests, 6.58s |
| `bun run --cwd packages/worker test test/recovery.test.ts test/recovery-property.test.ts test/control-plane.test.ts test/d1-parity.test.ts test/account-auth.test.ts` | PASS, 5 files, 39 tests, 12.16s; before expansion from one late fault to all 19 SQL boundaries |
| `bun run --cwd packages/worker test test/recovery.test.ts test/recovery-property.test.ts` (final source/tests, including account suspension) | PASS, 2 files, 10 tests, 8.38s |
| `bun run --cwd packages/worker test test/recovery-property.test.ts` (all-boundary fault version) | PASS, 1 file, 7 tests, 8.15s |
| `bun run --cwd packages/worker typecheck` | PASS, exit 0 |
| `bunx --no-install biome lint packages/worker/src/modules/control-plane/recovery.ts` | PASS, exit 0 |
| `bunx --no-install biome format packages/worker/src/modules/control-plane/recovery.ts` | PASS after targeted formatting |
| New property source formatting | Formatted/compared through Biome stdin using source configuration because current repository allowlist excludes this test path; exact comparison exit 0 |
| `git diff --check -- packages/worker/src/modules/control-plane/recovery.ts packages/worker/test/recovery-property.test.ts` | PASS, exit 0 |
| Full root/Rust/browser regression | Not run by this delegated recovery batch; integrating agent owns complete verification |

New [recovery property tests](../../packages/worker/test/recovery-property.test.ts) contain **7 tests**, including:

1. Fast-check generated cardinalities 0–16 active owners and 0–5 previously revoked keys; fixed seed `240602`, 20 runs with explicit 0/1/2/16 examples. Checks full final state, historical timestamps, one command and side-effect-free exact replay.
2. Four concurrent identical signed finalizes; original operation identity; changed semantic content; fresh nonce; suspended account and revoked recovered key replay denial.
3. Concurrent distinct finalization intents; one auth-version increment/audit/outbox.
4. Equal-cardinality key replacement between planning and commit; the identity-set fence rejects it even though counts match.
5. Fault injection at every one of 19 boundaries before/between/after the 18 transaction statements; rollback snapshot equality and same-intent successful retry. Fixed seed `240604`, explicit cases 0–18. A foreign-key invariant check remains clean.
6. Stale expected version and previously consumed nonce rollback.
7. Zero old active owners with mandatory independent administrator review; missing review denies, reviewed request succeeds and audit retains administrator identity.

This is **property-tested and integration-tested**, not a formal proof over all possible executions. The 19 explicit fault locations exhaust the bounded SQL statement-boundary model only; they do not simulate hardware durability failure or arbitrary production service behavior.

## Original-bug sensitivity and shrinking

An isolated archive copy under `/tmp/permahub-recovery-mutant-GaqU5a` retained the repaired code except restoring `expectedChanges: 1` for old-owner revocation. The shared working copy was never mutated for this check.

- Selected cardinality property failed as expected, exit 1, at `{active:0,revoked:0}` with HTTP 409 instead of expected 201.
- A second isolated generated run constrained active owners to 2–16, removed explicit examples and enabled verbose shrinking. It failed with seed `240602`, path `0:0:0`, shrinking `{active:4,revoked:3}` → `{active:2,revoked:3}` → **`{active:2,revoked:0}`**, two shrinks. HTTP 409 vs expected 201 confirms the precise historical multi-owner defect is caught.
- The command selected one test with `-t`; six unselected tests were reported skipped by the runner. No repository test was disabled or annotated skip.
- The initial archive invocation exited 127 because its package-local Vitest executable was absent. A symlink to the existing installed Worker dependencies fixed that harness setup; the subsequent failures above are assertion failures, not environment failures.

## Remaining limitations and integration notes

No production recovery endpoint or database was exercised. The expected-set snapshot is linear in active owner key count and serializes IDs into one bound JSON parameter, avoiding a SQL placeholder per key; the tested range is bounded to 16 old active owners. Extremely large key sets have no measured latency bound in this batch. Safe existing D1 transaction semantics are exercised by the affected parity suite, but no universal exactly-once distributed-system proof is claimed.

The transaction and current-state replay checks preserve the existing single-Worker/D1 trust boundary. A future product change introducing fresh-nonce recovery idempotency must add an explicit stable request identity rather than infer replay from the latest finalized request. No such API compatibility change is made here.
