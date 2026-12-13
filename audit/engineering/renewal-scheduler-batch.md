# PH-DATA-001 — durable renewal scheduler batch

## Scope

Owned code: renewal portion of `packages/worker/src/modules/products/reconciliation.ts`, new forward migration `0021_renewal_reconciliation.sql`, `storage-renewal.test.ts`, `site-renewal.test.ts`, and new `scheduler-property.test.ts`. Observation/expiry methods remain unchanged. Provider HTTP/journal implementation and Git/recovery changes belong to separate batches.

The finding was confirmed: the old due query rejected every source that had any renewal job, including failed preparation, a crashed prepared claim and unknown publication. A temporary missing policy could therefore remove an active generation from renewal forever.

## Implementation and risk analysis

The existing state enum remains `prepared`, `publishing`, `verified`, `failed`, `outcome_unknown`. Additive columns carry leases, `next_run_at`, attempts, version, manual attention, sanitized last error, immutable prepared manifest/contents/target snapshot, policy version and publication-attempt time. No historical migration is rewritten; no generation, attribution or receipt is deleted.

A source retains one successor ID across retries. Claiming uses an atomic `UPDATE ... RETURNING` with lease expiry, owner and monotonically increasing version. A stale runner cannot persist or activate under a later lease even if both use the same owner name. The production clock is sampled at every fence; deterministic `now` and an advancing test clock are supported without replacing the production clock with a stale poll time.

Known pre-effect failures retry after 60-second exponential backoff, bounded to one hour and eight failed claims. Pre-effect retries re-confirm the exact prepared IDs with the publisher so its staging TTL can be refreshed without re-signing. A changed manifest/locator set is marked for manual attention. Attempts after the publishing marker never call `prepare` or `writeReceipt` again.

Before publication, D1 atomically persists the publishing marker, traced command and quota reservation. Prepared content and the complete pointer-version snapshot are durable before that transaction. Receipt acknowledgement is durable before readback; verified readback evidence is durable before settlement and activation. A resumed job uses these records rather than publishing again. Unknown publication uses an optional read-only `reconcile` port. `unknown` is retried as a lookup with backoff; `not_found`, a missing lookup capability, missing legacy evidence or exhausted retries produces explicit `manual_attention=1`, preserving liability and the old serving pointer.

The activation batch retains account/policy/liveness, full release-set and pointer CAS checks. It replaces only its own provisional renewal attribution with the verified successor. All previous verified generations still count toward lifetime storage. Positive-byte settlement remains keyed to the same reservation and unique receipt. Valid all-empty generations retain the same policy, command and publication fences, but have no zero-amount reservation or artificial byte charge.

Independent review identified two concrete counterexamples after the first verification: D1 binary UTF-8 ordering differs from JavaScript's UTF-16 path ordering for `U+E000` and `U+1F600`; and the earlier scheduler incorrectly rejected a valid generation with zero total bytes. The source identity comparison now sorts both sets with the same protocol comparator. Zero-byte publication persists its command and attempted marker, skips byte reservation/settlement, and resumes through the same receipt/reconciliation path. Five added regressions cover the Unicode pair, normal empty-object renewal, lost publication response, readback retry, accounting/pointer preservation and missing-policy denial.

Existing legacy publishing/unknown rows predate the durable prepared-content contract. The migration marks them `LEGACY_RENEWAL_REQUIRES_RECONCILIATION` for manual attention rather than guessing prepared bytes or attempting another write. Prepared/failed rows remain due. Old callers using explicit insertion columns remain compatible with the extended schema.

## Verification executed

All provider effects below are fake ports or mocked HTTP/gateway responses; no live storage/provider operation occurred.

Environment: Bun 1.4.2; Worker Vitest 3.2.7/Cloudflare test runtime; tracked migrations applied to isolated D1 fixtures. HOME, XDG_CONFIG_HOME, XDG_CACHE_HOME and XDG_DATA_HOME point below `/tmp/permahub-renewal-scheduler`; credentials omitted using `env -i`, telemetry disabled.

| Command | Result |
|---|---|
| `bun run --cwd packages/worker test test/storage-renewal.test.ts test/site-renewal.test.ts test/scheduler-property.test.ts test/storage-attribution.test.ts test/renewal-port.test.ts test/consumers.test.ts` | **104/104**, 6 files, 22.70 s |
| `bun run --cwd packages/worker typecheck` | Pass |
| `bunx biome lint packages/worker/src/modules/products/reconciliation.ts` | Pass |
| `bunx biome format packages/worker/src/modules/products/reconciliation.ts` | Pass after owned-file formatting |
| `git diff --check` | Pass |

The first new regression run found four old assertions demanding permanent job exclusion after failure. They were replaced by stronger assertions for safe retry/resume with no additional publication. No failed test was removed. A broadened run temporarily observed ten failures in the concurrently edited HTTP-port fixture because it supplied a fake manifest digest after the adapter started validating the real digest. The owning root agent repaired that fixture; the final 104-test run includes all 16 HTTP-port tests passing.

New scheduler suite: 21 tests, including three fast-check async properties at fixed seed `20261212`, eight generated cases each. Inputs vary failure counts and byte sizes; shrinking is supported. A separate mutation check restores the old `NOT EXISTS(any job)` query condition while retaining actual D1 SQL execution. It finds a failing eventual-recovery property and shrinks the counterexample to one byte. This is explicit evidence that the property detects the historical defect.

Fault injection wraps real D1 requests and transactions, without mocking the business SQL. Twelve before/after interruption scenarios cover claim, prepared evidence, publishing admission, receipt persistence, readback-evidence persistence and activation. A crash after publishing admission but before any confirmed provider call becomes manual attention if the provider reports not_found; it does not silently issue a second mutation.

Other tested guarantees include expired/unexpired leases, three concurrent claims including reused owner names, transient policy recovery, current-clock expiry during preparation, exact staged identity, unknown/not_found outcomes, unavailable reconciliation, persisted receipt resume, pointer changes after publication, once-only settlement and full historical attribution. Existing Site tests continue to cover active/inactive channels, multiple logical releases, cross-account requests, mutation during prepare/verify, policy/quota changes, old serving preservation and later renewal cycles.

## Verification classification

- **Property-tested:** bounded generated transient failures eventually recover; exactly one publication/settlement and lifetime attribution on those histories.
- **Fault-tested on actual local D1:** the listed before/after persistence boundaries and concurrent lease scenarios.
- **Mutation counterexample found and shrunk:** old source-exclusion predicate violates eventual recovery for a one-byte source.
- **Not formally proven:** no unbounded temporal proof or deployed Cloudflare/provider correctness claim.

## Remaining limitations

- Manual-attention rows require an operational reconciliation procedure and alerting. Their durable fields are now queryable, but this batch does not add a public operator endpoint or delete/reset them automatically.
- Unknown provider uploads cannot be resolved merely by elapsed time or a missing receipt. Missing receipt evidence can intentionally hold quota indefinitely until an operator establishes the actual outcome.
- D1, publisher journal and provider are separate atomicity domains. The publishing marker narrows effects to one attempted identity; it cannot create an exactly-once network transaction. Safety can require manual attention when a crash occurs after durable admission and before the network call.
- Old deployment code predating this state machine must not continue polling alongside the new scheduler. Additive schema preserves old column compatibility but cannot teach old code the new lease semantics. Coordinate scheduler rollout; no deployment was performed.
- Local fixtures do not verify provider receipt trust, funding, gateway retention, Cloudflare deployed migration parity or live failure response.
- No scheduler speedup is claimed. More durable fences add work intentionally; performance baseline and end-to-end benchmarks remain separate work.

## Batch result

PH-DATA-001: **FIXED; locally VERIFIED for the test scope above**. No confirmed active source is silently lost due solely to a failed/prepared/unknown job: it remains due for safe recovery or has an explicit durable manual-attention responsibility. Lifetime attribution is preserved.
