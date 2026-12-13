# Public handle and Git alias contract

Public handles are lowercase DNS-safe slugs (`a-z`, `0-9`, `-`, 1–63 characters), unique in one namespace shared by accounts and workspaces. They are not display names. Account and workspace rows receive opaque defaults (`u-<32 hex>` and `w-<32 hex>`) at creation, so existing records are cloneable before a user chooses a friendly handle.

## Signed management

All requests use the normal v2 signed envelope:

- `POST /api/v2/accounts/handle`, action `accounts.handle.set`, payload `{idempotency_key,expected_version,handle}`.
- `POST /api/v2/accounts/handle/reserve`, action `accounts.handle.reserve`, payload `{idempotency_key,expected_version:0,handle}`. An account may hold up to 20 pending handles; only that account can activate one.
- `POST /api/v2/workspaces/:id/handle`, action `workspaces.handle.set`, payload `{idempotency_key,expected_version,handle}`. `expected_version` is the handle version, not the workspace resource version. Only the current workspace owner can change it.
- `POST /api/v2/handles/query`, action `handles.query`, payload `{cursor?,limit?}` for the caller's account/reservations and readable workspace handles.

`identity.query` returns `account.handle` and `account.handle_version`; `workspaces.query` returns the same fields per workspace. A rename creates an immutable `alias` row for the old handle. Old handles continue resolving to the same account/workspace and cannot be claimed again. The operation is guarded by the handle version and the normal signed authorization/nonce/idempotency transaction.

## Clone URL forms

```text
permahub://<workspace-handle>/<project-slug>/<bucket-name>
permahub://<owner-handle>/<bucket-name>
```

The bucket is URL-encoded as one segment (for example `Mã nguồn 你好 !` becomes `M%C3%A3%20ngu%E1%BB%93n%20%E4%BD%A0%E5%A5%BD%20%21`). A slash, backslash, control character, `.` or `..` bucket label cannot be represented as a clone alias. A bucket is the repository. Its immutable internal Git transport name remains a lowercase slug and may differ from the human bucket name. Each bucket has exactly one transport mapping; no child repository is created. Metadata rows outside those transport constraints return `clone_url:null` and keep their `legacy_clone_url` when possible.

`GET /api/v1/git/resolve/<alias path>` resolves public repositories without authentication. `POST /api/v2/git/resolve` with action `git.resolve` and payload `{url}` resolves public repositories or private repositories for a current bucket reader. The response contains `legacy_owner`, `repo`, `bucket_id`, `clone_url`, `legacy_clone_url`, and `authenticated`. It never grants access: the helper uses the signed bucket read route only when `authenticated:true` and otherwise falls back to anonymous public Git reads. Existing `permahub://ed25519:<public-key>/<repository>` URLs remain supported.
