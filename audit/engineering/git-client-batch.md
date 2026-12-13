# Git client admission batch

## Implemented

The Rust remote helper now gates managed pushes through signed `bucket.git.push.{admit,permit,register,commit,abort,status}` calls. It builds and sorts the full object closure, includes descriptor type, size and chunking information, and refuses closures above 1,600 objects before making the admission request. It verifies admitted batch order and bounds, rejects duplicate or unadvertised hashes, requests a per-batch permit before invoking the native uploader, registers only returned mappings, and commits through the server receipt. The helper omits `head`; the Worker selects its repository default branch.

The helper keeps a repository-local pending journal with the intent hash, idempotency key, operation ID and mappings for uploads whose receipts are already known. A repeated identical invocation reuses its operation key; a different intent is blocked until recovery finishes. Committed and explicitly fully released expired/failed operations clear the journal. An `outcome_unknown` permit never invokes the uploader. If the process knows complete mappings for a batch, it may replay registration with those mappings; unknown partial uploads stay blocked for reconciliation.

The CLI bridge validates the action, bucket, intent, batch and native mapping fields before signing. Admission validation caps the descriptor closure and checks ref targets against it. The signed transport continues to use a fresh nonce for each replay. Definitive admission rejections are returned to the Rust helper so it can clear an unadmitted local journal; transport ambiguity retains it.

## Compatibility

Managed private reads and anonymous public reads retain their existing paths. Managed pushes now use the admission protocol instead of legacy alias writes and direct object registration. Unmanaged legacy pushes are refused before any upload because they have no bucket admission route. Existing legacy signing and read code remains available for compatibility, but the remote helper does not use it to upload or update refs. Users of unmanaged legacy remotes will need a managed repository before pushing.

## Verification

All checks used a generated fixture HOME under `/tmp/opencode`, isolated XDG directories, and offline Cargo dependency resolution. No live storage uploader or production API was used.

- `cargo test --workspace --offline --locked` passed 17/17 with Rust 1.96.1 (7 unit tests, 5 authenticated integration tests, 5 protocol tests). `cargo fmt --all -- --check` and scoped `git diff --check` passed. The following CLI-only counts are from the previous batch.
- `bun run --cwd packages/cli typecheck`: passed.
- `bun test packages/cli/src/git-auth.test.ts`: passed (10 tests).
- The CLI contract test signed a 1,600-object admission payload twice, confirmed identical semantic payloads with distinct nonces, and rejected malformed idempotency input before transport.
- The Rust fixture counted fake uploader calls: viewer admission denial resulted in zero calls; an admitted push registered and committed; a simulated unknown permit and its replay did not increase the uploader count and reused the pending operation key.

## Journal recovery and fault injection

The pre-existing pending diff had already removed the unused Rust `mutate` method. The two remaining public request callers fetch metadata with GET. Managed mutations go through the signed bridge. The helper validates the entire admission batch list before upload, checks permit and registration operation and batch identities, and requires a matching commit receipt. A structured rejection clears only a fresh intent. A rejected replay preserves the operation and all saved mappings.

A stable file lock serializes writers in one Git directory. Each checkpoint syncs the new journal before atomic rename and syncs the parent directory on Unix. The helper saves the original `old` values and a digest of the API origin, bucket, owner and repository. Identical retries reproduce the original compare-and-swap payload even if remote refs have advanced. During `list for-push` the helper queries the signed operation status for the same remote, since Git can suppress `push` after discovering an up-to-date ref. Cleanup requires a matching operation, repository and bucket with state `committed`, `failed` or `expired`.

All four new regression tests failed against the incoming implementation and passed after repair. The authenticated clone test now tries to push a real object closure as a viewer and observes zero uploader calls. The new tests drive separate helper processes using an isolated Bun bridge fixture.

| Fault | Result |
| --- | --- |
| Registration subprocess exits, invalid acknowledgement or acknowledgement lost | Three saved mappings survive permission loss and another intent. Recovery preserves all transaction IDs, makes three total uploads and commits once. |
| Lost permit or mismatched batch | Zero uploads across the attempt and retry. The journal remains pending. |
| Second upload fails | Two uploader invocations including the failed call. No further upload, registration or commit on retry. |
| Commit reply lost after ref update | Direct replay preserves the original intent. List-only recovery ignores a mismatched status then accepts a matching terminal result. Both paths commit once. |
| Other process holds journal lock | Zero admissions and uploads while locked. Push succeeds after lock release. |

### Limits

The fake bridge models CLI exits and lost replies. It does not exercise a real provider, power loss, or the full Worker stack. A partial batch without all verified mappings remains blocked for reconciliation. The lock is local to one Git directory, while other clones rely on server-side claims. Pre-upgrade journals lack a remote digest and original ref values, so they can only be upgraded automatically when the original intent digest still matches. File locking uses the Rust standard library API available since 1.89. Only Unix behavior was exercised.
