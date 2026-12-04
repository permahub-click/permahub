# Legacy alias writes and ref recovery

POST `/api/v2/legacy-alias/write` with the normal signed v2 envelope and exact action `legacy_alias_write`. The signer is the current active owner key of `account_id`. The immutable target alias is `payload.legacy_owner`; it is bound by the signed payload digest. The v2 envelope keeps its existing `path` field and does not introduce a second unsigned target.

```json
{
  "idempotency_key": "unique-intent-id",
  "legacy_owner": "ed25519:<original-public-key>",
  "action": "refs/update",
  "repo": "repository",
  "payload": {
    "updates": [{ "name": "refs/heads/main", "old": "<old-sha1>", "new": "<new-sha1>", "force": false }]
  }
}
```

The other supported action is `deploy`; its inner payload is `{project,branch,manifest_tx_id}` or `{project,branch,rollback_id}` and `project` must match `repo`. It uses existing legacy stored manifests and routing, not a new Irys upload path. Existing object registration guards still apply. Unsupported actions and cross-account aliases are rejected. No old-owner signature is synthesized and revoked keys remain rejected on both v1 and v2.

D1 admission uses the shared command transaction, nonce checks, semantic idempotency, ownership guard, audit and outbox. The original v2 envelope and admitted operation ID reach the DO, which independently verifies the current signer, alias ownership and command hash before acting. Ref CAS, object existence/type and ancestry checks remain unchanged. Deployment commit and its replay receipt are atomic in the catalog DO. The admission status remains `accepted`; inspect the returned `receipt` for the local effect and projection outcome. This is not a live provider receipt.

## Ref recovery

For v1 refs, an optional signed `payload.operation_id` identifies the intent; if absent, the signed nonce is the operation ID. IDs must match `[A-Za-z0-9_-]{1,128}`. The Repo DO atomically commits the ref batch, symbolic HEAD, `command_receipts(operation_id,ref_name,committed_sha,committed_at)` and the operation's owner/repository/content hash plus committed snapshot. No receipt exists for a failed CAS or partially failed batch.

The response retains `refs` and `head` and adds `operation_id`, `receipts`, and `status`:

- `committed`: the ref transaction committed and projection calls completed.
- `committed_projection_pending`: the ref transaction committed; KV or catalog projection needs recovery.

A retry of an already committed operation bypasses catalog nonce consumption only after signature/current authorization and exact intent checks. A changed payload under the same operation ID returns 409. A revoked key cannot recover a receipt through the write endpoint. A new, uncommitted operation still follows normal nonce admission and ref CAS.

Retry with the same signed envelope while it is fresh, or sign the unchanged payload with a fresh nonce while retaining explicit `payload.operation_id`. V2 retries retain the same `idempotency_key` and use a fresh v2 signature/nonce. Ref retries return the original committed receipt without changing refs again; projection rebuilding uses current authoritative refs, so an older retry cannot overwrite newer projected refs with its historical snapshot. The receipt records deletion as the zero SHA.

Receipts are stored in DO SQLite and survive instance recreation. This patch adds no automatic background projection poller; an authorized retry repairs projection. A missing pre-commit receipt does not authorize bypassing nonce checks or blindly replaying an ambiguous mutation. Existing pre-upgrade writes have no retroactive receipts.
