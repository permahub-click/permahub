# Product API integration contract

Mount `productsRouter` from `./modules/products` at `/api/v2` **before** the control-plane router. To enable read-only native verification, mount `createProductsRouter(createRuntimeProductPorts)` instead. `createProductsRouter` accepts either trusted ports or a per-request `(env:Env)=>ProductPorts` factory. The runtime factory uses optional `Env.IRYS_DEVNET_GATEWAY` and leaves Fullstack admission and OCI verification unavailable. All endpoints below are POST, with the existing v2 signed envelope, exact full path and action. Payload schemas reject unknown fields at every level. Every command has `idempotency_key` (opaque string) and `expected_version` (nonnegative integer), omitted below for readability. Query payloads do not have those fields.

Creating a bucket atomically creates its private Git identity (default branch `main`). `bucket.git.configure` updates visibility and default branch using the bucket resource version. There is no child repository creation API. Migration 0024 preserves immutable legacy Git identities and splits old nested repositories into sibling buckets with inherited ACLs and tombstones.

Managed refs derive symbolic HEAD from `refs/heads/<default_branch>`. Both public v1 and authenticated v2 reads reflect current metadata, even for an empty repository. A helper advertises the symbolic target to Git only after that branch exists. A managed push cannot choose a different default. Existing DO-only repositories retain legacy HEAD behavior. A stored receipt describes the original decision, not subsequent metadata changes.

All creations below return the shared CommandResult (`resource_id`, `resource_version`, `operation_id`, `status`, `status_url`). Metadata commands return 201/succeeded; provision/update/stop intents return 202/accepted. Retries need a fresh signature/nonce and unchanged command payload/key. Signed query responses have `items`, `next_cursor`, `observed_at`; pagination is ordered by ID, with default 50/max 100. The response bookmark is `X-D1-Bookmark`.

| Path suffix                             | Action                        | Additional payload                                               | expected_version refers to                            |
| --------------------------------------- | ----------------------------- | ---------------------------------------------------------------- | ----------------------------------------------------- |
| `/bucket`                               | `bucket.create`               | `project_id,name`                                                | owning bucket-kind project                            |
| `/sites`                                | `sites.create`                | `project_id,name`                                                | owning sites-kind project                             |
| `/services`                             | `services.create`             | `project_id,name`                                                | owning fullstack-kind project                         |
| `/appforge/apps`                        | `appforge.apps.create`        | `project_id,name`                                                | owning appforge-kind project                          |
| `/bucket/:id/git/configure`             | `bucket.git.configure`        | `visibility:private\|public,default_branch`                      | Bucket resource                                       |
| `/bucket/:id/generations`               | `bucket.generations.create`   | `network:irys-devnet,predecessor_id?,contents`                   | Bucket resource                                       |
| `/sites/:id/generations`                | `sites.generations.create`    | same                                                             | Site resource                                         |
| `/appforge/apps/:id/generations`        | `appforge.generations.create` | same; scope is metadata/manifests/references                     | App resource                                          |
| `/generations/:id/verify`               | `generations.verify`          | none                                                             | generation (starts at 1)                              |
| `/bucket/:id/activate`                  | `bucket.activate`             | `generation_id`                                                  | active pointer (0 if absent)                          |
| `/sites/:id/releases`                   | `sites.releases.create`       | `label,generation_id`                                            | Site resource                                         |
| `/sites/:id/releases/:releaseId/renew`  | `sites.renew`                 | `new_generation_id`                                              | release active-generation pointer (0 if absent)       |
| `/sites/:id/bindings`                   | `sites.bindings.create`       | `fqdn`                                                           | main site channel/binding                             |
| `/sites/:id/bindings/:binding/unbind`   | `sites.bindings.unbind`       | none                                                             | main site channel/binding                             |
| `/sites/:id/activate`                   | `sites.activate`              | `branch,release_id`                                              | channel (0 if absent)                                 |
| `/sites/:id/rollback`                   | `sites.rollback`              | `branch,release_id`                                              | channel; release must have prior activation in branch |
| `/services/:id/releases`                | `services.releases.create`    | `label,image,spec`                                               | Service resource                                      |
| `/services/:id/workloads`               | `workloads.create`            | `release_id,network:akash-sandbox,expires_at`                    | Service resource; creates stopped metadata only       |
| `/services/:id/preview`                 | `services.preview`            | `release_id,network:akash-sandbox,expires_at`                    | Service resource                                      |
| `/workloads/:id/update`                 | `workloads.update`            | `release_id,network:akash-sandbox,expires_at`                    | workload                                              |
| `/workloads/:id/renew`                  | `workloads.renew`             | same; release must equal current release                         | workload                                              |
| `/workloads/:id/stop`                   | `workloads.stop`              | `reason:user`                                                    | workload; requires no spend entitlement               |
| `/appforge/apps/:id/drafts`             | `appforge.drafts.save`        | `metadata,manifest`                                              | draft (0 if absent)                                   |
| `/appforge/apps/:id/releases`           | `appforge.releases.create`    | `label,draft_version`                                            | App resource                                          |
| `/appforge/releases/:id/verify`         | `appforge.releases.verify`    | none                                                             | immutable release, always 1                           |
| `/appforge/releases/:id/deploy-preview` | `appforge.preview.deploy`     | `artifact_path,service_id,spec,network:akash-sandbox,expires_at` | target Service resource                               |
| `/bucket/:id/renew`, `/sites/:id/renew` | `bucket.renew`, `sites.renew` | none                                                             | owning resource                                       |
| `/appforge/releases/:id/backup`         | `appforge.backup`             | none                                                             | immutable release, 1                                  |

`contents` is a nonempty array (max 128) of `{path,locator,sha256,size}`; normalized relative paths are unique, locator is a typed Irys Devnet object identifier, SHA-256 is 64 lowercase hex, size is a nonnegative safe integer. The server hashes the canonical content list. Site generations require `index.html`. Creating a generation records references only and does not upload or verify bytes. The 52/56-day target is recorded only after trusted verification, never promised as provider retention.

Site releases keep their original immutable `generation_id`. `/sites/releases/query` additionally returns `active_generation_id` and `active_generation_version`; its verification evidence and due dates describe that effective physical generation. Activation and rollback select the logical release using its current physical generation, initialize an absent pointer for historical releases, and reject renewal races during readback. They do not reset renewed storage to the original locator set. The trusted scheduler renews each due physical source once and atomically switches every captured active resource/release pointer, preserving release identity, channels and bindings. Pointer/ownership/policy/quota changes prevent stale activation; an uncertain publication remains recorded for reconciliation rather than being submitted again. Release creation, activation and manual renewal reject a source generation whose renewal already completed; use its current generation instead of reintroducing a source that cannot be claimed again.

The account-scoped signed `/usage/query` response includes `storage:{account_id,unit:'bytes',basis:'registered-content',generation_policy:'lifetime-verified',attributed_bytes,preparing_bytes,verified_bytes,workspaces:[{workspace_id,attributed_bytes,preparing_bytes,verified_bytes}]}`. Totals share the query's authorization transaction snapshot and the same ownership projection as account/workspace/global storage quota checks. All verified generations count for the lifetime of the account. With eight verified generations of 60 MiB, usage is 480 MiB even if only one is active and rollback retention is three. Preparing bytes are shown separately and also count toward admission. Every preparing or verified generation counts its registered path sizes once, including retained historical generations; repeated channels do not multiply them. Shared locators/digests do not deduplicate tenant attribution. Failed generations are excluded consistently from all three quotas. Scoped AppForge backup jobs contribute their document size, not referenced OCI/media bytes; cancelled/failed jobs which never attempted publication stop contributing. Renewal publication reservations and unknown outcomes retain attribution until registered generation contents replace them, without double counting at activation. These are registered content and outstanding publication measurements, not a provider physical-storage report or a new retention/window policy. The projection requires migration `0016_storage_attribution.sql` and also covers rows created before that migration. Generation and backup admission audits include typed `storage_bytes` detail.

`image` is a registry/repository reference pinned by `@sha256:<64 lowercase hex>` (no scheme, credentials, tags, or mutable references). `spec` is `{cpu_millis,memory_mib,ephemeral_disk_mib,replicas,port,platform}`; positive integers, port <=65535, platform `linux/amd64|linux/arm64`. These are declarations, not preapproved compute profiles. `expires_at` is absolute Unix seconds in the future. Mainnet is rejected.

`metadata` is `{name,description?,homepage?}`. `manifest` is `{schema_version:1,artifacts:[...]}` (nonempty, max 128, unique normalized paths). Supported artifact shapes:

- `{kind:oci-image,path,image,sha256,size}`; image must contain the same digest.
- `{kind:archive|source|document,path,backend:irys,network:irys-devnet,locator,sha256,size}`.

No AppForge bytes/base64/media fields or upload endpoints exist. Published snapshots are immutable; validity of a manifest never asserts referenced-byte availability. Preview linkage requires trusted reference verification and goes through the same service release/workload admission as normal Fullstack Preview, pinned to the exact digest.

Signed queries all accept `{project_id?,resource_id?,cursor?,limit?}`. `resource_id` means the parent resource for child lists, except `/workloads/query` where it filters one workload and `/bucket/query`, `/sites/query`, `/services/query`, `/appforge/apps/query` where it filters the resource itself. `project_id` filters owning project. Actions:

| Path suffix                     | Action                         |
| ------------------------------- | ------------------------------ |
| `/bucket/query`                 | `bucket.query`                 |
| `/bucket/git/query`             | `bucket.git.query`             |
| `/generations/query`            | `generations.query`            |
| `/evidence/query`               | `evidence.query`               |
| `/sites/query`                  | `sites.query`                  |
| `/sites/releases/query`         | `sites.releases.query`         |
| `/sites/channels/query`         | `sites.channels.query`         |
| `/sites/history/query`          | `sites.history.query`          |
| `/services/query`               | `services.query`               |
| `/services/releases/query`      | `services.releases.query`      |
| `/workloads/query`              | `workloads.query`              |
| `/workloads/observations/query` | `workloads.observations.query` |
| `/appforge/apps/query`          | `appforge.apps.query`          |
| `/appforge/drafts/query`        | `appforge.drafts.query`        |
| `/appforge/releases/query`      | `appforge.releases.query`      |
| `/appforge/links/query`         | `appforge.links.query`         |

Workload query includes independent desired/observed generations and chain/lease/runtime/endpoint evidence; absence of observations is unknown, never ready/closed. Product metadata is private and tenant-scoped. Legacy repository refs remain authoritative in existing DO APIs; new repository metadata does not migrate refs. Site channel activation is v2 metadata and does not claim legacy hostname routing has changed. External-domain bindings, builds and logs are unavailable until their trusted capabilities exist.

Assigned site bindings apply only to the `main` channel and accept non-reserved, single-label fully qualified subdomains of `permahub.click`. Use `main` as `:binding`. Binding checks the legacy catalog's direct-name and alias records before an atomic D1 channel-version CAS. Catalog unavailability fails closed. Unbind marks the route inactive, clears the FQDN so another site can bind it, and records the previous value as `released_fqdn` in the command result and audit detail.

Legacy hostname writes check both the direct name and its cloud HTTPS alias against existing site bindings when `CONTROL_DB` is present. A lookup failure blocks the write. The D1 read and Durable Object write are separate operations, so a concurrent v2 bind can still race with legacy admission.

Repository query includes `legacy_owner` for existing Git remotes, `clone_url` for the new handle-based alias when the repository name is supported by the Git helper, and `legacy_clone_url` for the canonical public-key fallback. Workspace repositories use `permahub://<workspace-handle>/<project-slug>/<bucket-name>`; standalone personal repositories use `permahub://<owner-handle>/<bucket-name>`. Each bucket is one Git repository; bucket names are percent-encoded URL segments. `legacy_clone_url` remains available for existing clients, and existing `permahub://ed25519:<public-key>/<repository>` remotes stay supported. `visibility_enforcement:'bucket-acl'` describes metadata/ref authorization; public aliases are anonymous-read only, while private aliases resolve through the signed Git route and still require current bucket access. Handle values are globally unique lowercase slugs; old handles remain aliases for the same account/workspace and are never recycled. Use the signed `accounts.handle.set` and `workspaces.handle.set` commands, or `accounts.handle.reserve` for a pending account handle, to manage them. The resolver does not grant Git authority and always maps aliases to the immutable `legacy_owner` and repository record.

Missing approved storage/compute policy returns `503 POLICY_UNCONFIGURED`. Configured policy without a validated writer/provider returns `503 DEPENDENCY_UNAVAILABLE`; no native upload, fake verification, chain transaction, or wallet is attempted. Verification/activation without a trusted verifier returns `DEPENDENCY_UNAVAILABLE`. Stale expected version returns 409, cross-tenant writes return 404, unknown fields return 400. Metadata operations remain available in Free.

## Read-only static asset import from Bucket Git

For a signed `bucket.git.read` request to `/bucket/:id/git/read`, use
`{kind:"static-assets",repo,ref,sha,directory}`. The current named branch must
still point to the selected commit. The directory is an explicit relative
browser-ready output path, not the repository root. The result is
`{commit,directory,contents}`; it never writes or returns arbitrary Git bytes.
Only bounded regular files with native Irys Devnet locations are eligible.
A bounded chunked Site file uses the explicit `chunks_<manifest ID>` locator,
verified and reconstructed from the configured Devnet gateway; automatic
renewal of that locator format is not wired. The output must contain a root `index.html`. This uses the
existing Bucket ACL before and after the read. It neither executes source code
nor registers, verifies, or activates a Site; those remain separate signed Site
operations.

## Gateway readback evidence and UI fields

`createNativeDevnetReadbackPort({network:'irys-devnet',gateway,fetcher?,maxObjectBytes?,maxTotalBytes?,timeoutMs?})` streams every required object through Workers `crypto.DigestStream('SHA-256')`. Both exact declared size and SHA-256 must match. Native verification requires 43-character native IDs. The gateway is a trusted operator-configured HTTPS origin, without credentials/path/query/hash; it is not user input. Redirects and legacy fallback are disabled. Network identity is trusted configuration, not inferred from ID length or an HTTP response. Missing gateway leaves metadata available and verification unavailable. Invalid configuration affects verification only.

Read budgets default to 64 MiB per object and total generation, with one 30-second deadline covering the whole generation. These are technical read budgets, not approved storage quotas. No complete object body is buffered; objects are read sequentially and streams are cancelled on failure/timeout. This module imports no native SDK, uploader or wallet graph and performs no provider writes.

Successful native verification and every activation/rollback store an immutable, content-addressed `irys-readback:<sha256>` evidence row in the same guarded D1 transaction. A stale activation or partial readback creates no successful durable evidence. `0003_product_evidence.sql` is required and auto-discovered by test migrations.

- `/generations/query` adds nullable `verification_scope`, `receipt_verification`, `verification_gateway`.
- `/bucket/query` adds nullable `activation_evidence_ref`, binding the pointer to fresh activation evidence.
- `/sites/history/query` adds nullable `evidence_ref`, binding each activation/rollback to its fresh evidence.
- `/evidence/query` (`evidence.query`) accepts the normal query payload; `resource_id` filters the owning Bucket/Site/App resource. Each item includes `id,generation_id,evidence_sha256,manifest_sha256,verification_scope,backend,network,gateway,checked_at,required_count,verified_count,total_bytes,receipt_verification,summary`. `summary` carries the same scope plus the full checked path/locator/digest/size set.

The exact verification label is **gateway-content-readback** and receipt status is **not-performed**. This proves byte availability/integrity through that configured gateway at `checked_at`. It does not verify Irys receipt signatures, consensus, upload provenance, payment, future retention or a fresh 56-day provider lifetime. Renewal due dates remain product targets; no upload/renewal was performed. Existing injected custom ports without a native readback summary keep these added fields null. UI must not silently label those legacy/custom evidence strings as native readback evidence.

## Trusted observations and scheduler integration

`recordTrustedWorkloadObservation(dbSession,accountId,workloadId,port,now?)` is a server-only ingestion API. The port is `{network:'akash-sandbox',chainId,source,observe(target)}`; it authenticates the adapter and validates tenant/deployment/provider/lease correlation before returning evidence. It must never wrap public JSON supplied by a caller. Runtime factory installs no observation port and this implementation exposes no public callback route.

`observe` returns the strict `WorkloadObservation` exported type: `{schema_version:1,network:'akash-sandbox',observation_id,account_id,workload_id,observed_generation,chain_id,deployment_id?,provider_id?,lease_id?,chain_state,lease_state,runtime_state,endpoint?:{url,reachable:boolean|null},observed_at,external_evidence_ref}`. State enums match the existing workload query. Endpoint URLs must be HTTPS without credentials. Active lease/readiness requires correlated confirmed chain/deployment/provider/lease identities; endpoint reachability remains an independent observation. Source/workload chain IDs must match and Mainnet is rejected.

An immutable observation journal plus latest projection, audit and outbox commit together, guarded by current workload version/generation and monotonically increasing observation time. Repeated `(source,observation_id)` returns the same evidence ref; changed content conflicts. Stale generations, older/equal timestamps from distinct observations, wrong tenants/chains and unknown fields are rejected. Readiness/closure observations never mutate desired state or settle reservations. Unknown chain/lease/runtime values remain unknown, with prior evidence retained in the journal.

`/workloads/observations/query` (`workloads.observations.query`) uses the normal query payload; `resource_id` filters workload ID. Items include immutable journal `id,source,observation_id,payload_sha256,observed_at,recorded_at,command_id,observation`. Workload query's existing `evidence_ref` points to the durable journal record, rather than trusting an arbitrary adapter URL.

`expireProductWorkloads(dbSession,{now?,limit?,cleanupDeadlineSeconds?})` polls expired running Sandbox workloads (default batch 25/max 100). It atomically CAS-updates desired state to stopped, increments desired generation/version, cancels superseded accepted/running commands, appends a system expiry command/audit, emits `workloads.stop` in the existing outbox, and schedules cleanup reconciliation. It returns `{stopped,raced,operation_ids}`. Default cleanup attention deadline is 300 seconds, an operational retry bound; deadline expiry does not prove cleanup or release liability. Repeated/concurrent runs do not duplicate expiry; a concurrent authorized renewal invalidates the expiry CAS. It never redeploys or changes observed state, and keeps all reservations held until separately evidenced settlement.

Parent Worker scheduler wiring (the actual cron configuration remains parent-owned):

```ts
import { expireProductWorkloads } from './modules/products';

export default {
  fetch: app.fetch,
  scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext) {
    if (!env.CONTROL_DB) return;
    ctx.waitUntil(
      expireProductWorkloads(env.CONTROL_DB.withSession('first-primary'), { limit: 25, cleanupDeadlineSeconds: 300 }),
    );
  },
};
```

Each invocation handles one bounded page. Later ticks recover remaining due rows; a single invocation must not loop without a bound or depend on an open browser. Attach the promise with `waitUntil` so the scheduler owns its lifetime. This function neither consumes the outbox nor calls an external stop executor. Until that separately authorized executor exists, UI must continue to show termination requested / external state unknown (or its last observed state), including after the cleanup attention deadline. Both Preview admission and trusted observations reject the whole case-insensitive `akashnet` / `akashnet-*` Mainnet chain family, not just `akashnet-2`.

The scheduler path deliberately works after key revocation or spend-policy suspension. Expiry commands have type `workloads.expire`, actor `system:expiry`, and retain the initiating key/auth-version only as historical traceability; they do not claim a fresh user signature. Future stop consumers must use the separately bounded safety-cleanup capability and validate current desired generation/owned deployment. New-spend authorization checks are not a substitute for that cleanup capability. No external stop transaction is sent by this scheduler module.

Tests: `readD1Migrations('./migrations')` discovers 0002 automatically. Existing `test/setup.ts` applies it. Product tests additionally mount their own Hono app, so they do not require parent router changes. Run `bun run --cwd packages/worker test test/products.test.ts` and worker typecheck.
