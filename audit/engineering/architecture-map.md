# Permahub current architecture map

Snapshot: `main`, HEAD `5146f4c2d3b6a74f23a663c3bce715580be94a74` (the referenced audit commit). Initial working tree: `?? audit/`; no tracked modifications were reported at reconnaissance. This document describes source read during Phase 1, before remediation batches; later source changes require a delta review. Existing comprehensive audit evidence is preserved.

## Scope and evidence limits

This delegated task read all 19 tracked SQL migration files, the Worker entrypoint/coordinators and domain boundaries, package manifests, runtime provider factories/configuration, provider implementations, CLI/Rust write/read boundaries, frontend state paths and CI orchestration. No repository `AGENTS.md` or ancestor `AGENTS.md` was found. Project development instructions were read in [DEVELOPMENT.md](../../DEVELOPMENT.md). The UI/UX skill and its review checklist were read for source-based accessibility analysis only.

This is a source-derived map, not execution evidence. This task ran no test suite, benchmark, migration application, provider request, deployment or production probe. Existing test declarations establish candidate coverage, not a new passing result. The root agent owns baseline commands and the other engineering documents. Historical test counts and prior audit reproductions are not repeated as current runs. A useful invariant catalog accompanies this map in [invariant-catalog.md](invariant-catalog.md).

## Monorepo and runtime boundaries

| Component | Responsibility and entry | Direct/runtime dependency boundary | Current evidence classification |
|---|---|---|---|
| Dashboard | Astro static pages; [AppShell.astro](../../apps/web/src/components/AppShell.astro), [app.ts](../../apps/web/src/scripts/app.ts), dashboard/workspace/product/build scripts | Shared v2 contracts; browser WebCrypto; signed Worker HTTP; IndexedDB for device identity | Implemented; source reviewed; browser behavior not exercised by this task |
| Landing/docs | Astro static site and Markdown content in `apps/landing` | Astro/Tailwind; separate build/Playwright scope | Implemented; no current build claim |
| API/control plane | Hono Worker [index.ts](../../packages/worker/src/index.ts) | D1, KV, Durable Objects; shared/build packages; server-injected provider ports | Implemented control-plane authority; optional capabilities fail closed |
| Shared protocol | [shared index](../../packages/shared/src/index.ts), [v2 signing](../../packages/shared/src/contracts/v2/signing.ts), validation/contracts | WebCrypto Ed25519, canonical JSON, Git/chunk/domain primitives | Used by TS clients/server; Rust delegates signing rather than importing TS |
| CLI | [CLI entry](../../packages/cli/src/index.ts), [control client](../../packages/cli/src/control.ts), [Git auth bridge](../../packages/cli/src/git-auth.ts), [upload bridge](../../packages/cli/src/upload.ts) | Shared; provider package imported by relative source path, although CLI manifest lists shared only | Local keys/account bindings and trusted-process provider boundary |
| Rust Git helper | [main.rs](../../packages/git-helper/src/main.rs) | libgit2, reqwest, fixed CLI subprocess for signing/auth/upload; no API seed in runtime helper | Git closure, fetch/push and protocol handling; write ordering defect exists |
| Native provider package | [storage](../../packages/providers/src/storage.ts), [uploader](../../packages/providers/src/uploader.ts), [renewal server](../../packages/providers/src/renewal-server.ts), Akash client | Pinned Irys SDK; separately provisioned storage signer and file journal; trusted gateways | Native SDK implementation exists; no live capability evidence in this task |
| Build contract package | [client](../../packages/builds/src/client.ts), provenance, registry/source/publisher modules | Trusted isolated builder, publisher verification key and registry reader supplied by operator | Protocol/verifier/client implemented; no default builder/registry |
| Akash Node adapter | [service](../../packages/akash-adapter/src/service.mjs), [SDK boundary](../../packages/akash-adapter/src/sdk.mjs), [SQLite journal](../../packages/akash-adapter/src/journal.mjs) | Pinned chain SDK; authoritative authorization callback; optional executor; Node SQLite | Read transport and injected fixture/live-sandbox executor boundaries exist; concrete live signer/transport not demonstrated |

The root [manifest](../../package.json) declares eight Bun workspaces; Rust workspace contains the Git helper. CI selects Bun `1.4.2`, Node `24`, Rust stable. Provider/Akash packages declare Node `>=22.18.0 <25`. The root manifest has no `packageManager`/engine pin and uses the committed Bun lock; some package-local npm locks also exist. These are configuration facts, not locally measured runtime versions.

## Authority and data flow

```mermaid
flowchart TD
  B[Browser / CLI: untrusted request data] --> V2[Exact v2 envelope / current principal]
  R[Rust remote helper] --> CLI[Fixed CLI auth/sign/upload bridge]
  CLI --> V2
  V2 --> ACL[Current project/resource ACL resolution]
  ACL --> TX[D1 command batch: auth + ACL + nonce + quota + CAS + command + audit + outbox]
  TX --> D1[(D1 control authority)]
  TX --> Alias[Admitted original v2 envelope]
  Alias --> DO[(Object catalog / per-repository Durable Objects)]
  R --> Upload[Local native uploader]
  Upload --> PJ[(Durable local native write journal)]
  Upload --> Irys[Irys Devnet boundary]
  D1 --> Consumers[Leased scheduled consumers]
  Consumers --> Provider[Trusted build / renewal / observation ports]
  Provider --> External[Isolated provider / gateway / registry boundary]
  DO --> KV[(KV public projections)]
  D1 --> Public[Site serving / public alias routes]
  DO --> Public
```

The direct Rust-to-uploader edge currently precedes Worker write admission. It is a defect to remove, not an approved architectural guarantee. D1, each DO, the local journal and a provider are separate atomicity domains. There is no distributed transaction joining them. Rechecking authority and persisting intent/fences narrows races but does not create atomic cross-store revocation or exactly-once network delivery.

### Actor, resource owner and billing owner

The signed envelope identifies the actor account/key. ACL resolution sets `authorityAccountId` to the immutable storage/billing account selected by the server; `resourceAccount(ctx)` returns that authority. Workspace/bucket access ownership may transfer while storage ownership remains on original accounts. [Access policy](../../packages/worker/src/modules/access/policy.ts) composes current membership, roles, account liveness, tombstones and project/workspace status into predicates used inside command/query batches.

[Workspace transfer](../../packages/worker/src/modules/access/domain.ts#L464) promotes an eligible admin to owner and deliberately demotes the previous owner to **admin**. Transfer alone therefore does not remove write permission. A valid legacy-ACL regression must remove/demote the former owner or explicitly assert whatever write rights their current role retains. The binding in `legacy_owners` is not a membership grant.

## HTTP and protocol surface

| Mounted surface | Responsibility | Admission / trust semantics |
|---|---|---|
| `/api/auth/*` | WorkOS OAuth/device authorization; enroll/poll/decision/session/logout/config | Unsigned bootstrap device-possession proof; exact configured origins, cookies, OAuth state/PKCE, explicit consent; not a v2 business mutation envelope |
| `/api/v2/bucket/:id/git/read` | Authenticated private Git refs/object read | Signature, current resource read ACL, nonce transaction; repository reachability; recheck before returning external reads; no private KV projection |
| `/api/v2/access/*`, transfer/delete/restore, standalone buckets | Current ACL, invitations, promotions, lifecycle/tombstones | Shared command admission plus role/tenure/version/cooldown SQL fences |
| `/api/v2/bucket`, `/sites`, `/services`, `/appforge/*` | Resource metadata, repositories, generation verification/activation, releases/channels/workloads, AppForge | Shared v2 admission; server-derived resource authority; trusted provider ports only |
| `/api/v2/sources`, `/build-configs`, `/builds*` | Immutable source/config and admitted build/log/cancel workflows | Project ACL; approved immutable build policy; pipeline dependency gate; signed bounded log query |
| `/api/v2/accounts*`, `/workspaces`, `/projects`, handles, usage/activity/operations queries | Identity/key/recovery/control-plane authority | Shared auth/nonce/idempotency; recovery has separate restricted authority and custom batching |
| `/api/v2/legacy-alias/write` | Current v2 actor operates old-owner DO resources | Original signed envelope crosses DO boundary; command hash lookup and current ACL rechecked; durable DO receipts |
| `/api/v1/git/resolve/*` | Public handle-to-canonical Git alias | Public visibility/liveness; no-store; private alias resolution requires signed counterpart |
| `/api/v1/bucket/*` | Anonymous public refs/object reads and v1 signed writes | Legacy signature and current key checks; native gate; legacy ACL/accounting gaps remain |
| `/api/v1/deploy*`, `/flashns*`, `/dns-query` | Historical deployment/FlashNS records, DNS resolution and routing | DO authority; namespace/system-domain protection; historical reads preserved |
| Host routing / `/api/v1/flashns/resolve/:fqdn/*` | D1 active Sites first, then legacy DO domains | GET/HEAD, path normalization, verified generation lookup, public immutable cache, egress accounting |

Sources: [Worker entry](../../packages/worker/src/index.ts), [control router](../../packages/worker/src/modules/control-plane/router.ts), [product router](../../packages/worker/src/modules/products/router.ts), [access router](../../packages/worker/src/modules/access/router.ts), [build router](../../packages/worker/src/modules/builds/router.ts).

v2 uses canonical POST path/action/environment/account/key/public key/timestamp/nonce/payload hash and Ed25519 verification. Accepted time window is `now−300s` through `now+30s`. Semantic idempotency excludes timestamp/nonce/signature but binds actor, route, environment and full semantic payload. Fresh-nonce replay is reauthorized. Public reads and bootstrap auth have intentionally different trust semantics and should not be merged into the signed-command transport merely because they use JSON.

## Complete migration inventory

All listed files were read in full. This is an inventory of committed definitions, not confirmation that any remote database applied them.

| Migration | Authority added / constraint consequence |
|---|---|
| [0001_control_plane.sql](../../packages/worker/migrations/0001_control_plane.sql) | Accounts/owner keys/legacy binding; workspaces/projects; per-key nonces; semantic command uniqueness; SQL guard CHECK; immutable audit intent/outbox/inbox; operation/reconcile states; approved meter policies, counters, reservations and unique settlement receipts |
| [0002_products.sql](../../packages/worker/migrations/0002_products.sql) | Product resources; DO-authoritative repository metadata; preparing/verified/failed generations; frozen contents; resource active pointer; immutable Site/service/Forge releases; channels/history; desired workloads vs independent observations; drafts/verification/deployment links; verified generations cannot update/delete |
| [0003_product_evidence.sql](../../packages/worker/migrations/0003_product_evidence.sql) | Append-only gateway readback and trusted observation evidence; explicit `receipt_verification='not-performed'`; active/history evidence references |
| [0004_builds.sql](../../packages/worker/migrations/0004_builds.sql) | Immutable unverified source snapshots/configuration; approved immutable policy content; source build state machine, ready evidence CHECK, irreversible cancellation and terminal-state triggers |
| [0005_site_routing.sql](../../packages/worker/migrations/0005_site_routing.sql) | Assigned hostnames/route state, unique non-null fqdn |
| [0006_storage_renewals.sql](../../packages/worker/migrations/0006_storage_renewals.sql) | One renewal job per source; unique successor; prepared/publishing/verified/failed/unknown; owner and receipt/evidence only; **no lease/version/next_run_at** |
| [0007_forge_backups.sql](../../packages/worker/migrations/0007_forge_backups.sql) | Scoped backup evidence and prepared/attempted/verified jobs; command/release linkage; UPDATE-protected backup evidence |
| [0007_site_release_active_generation.sql](../../packages/worker/migrations/0007_site_release_active_generation.sql) | Mutable physical-generation pointer per immutable logical Site release; backfills original generation; pointer target lacks explicit generation FK in this migration |
| [0008_workload_credential_cleanup.sql](../../packages/worker/migrations/0008_workload_credential_cleanup.sql) | Unique workload/generation revocation marker; persisted only after successful revoke |
| [0009_entitlement_versions.sql](../../packages/worker/migrations/0009_entitlement_versions.sql) | Seeded `free-v1` count/storage/egress/build/preview/log/renewal/retention entitlements. Separate from operator-approved spending meter policies |
| [0010_build_dispatch_state.sql](../../packages/worker/migrations/0010_build_dispatch_state.sql) | created/authorized/submitted/running/completed dispatch phase; additive backfill based on prior build/step markers |
| [0012_recovery.sql](../../packages/worker/migrations/0012_recovery.sql) | Recovery policy/request/admin flags; partial unique index permits at most one pending request per account |
| [0013_quota_usage.sql](../../packages/worker/migrations/0013_quota_usage.sql) | Account/global egress counters, bounded CHECK guards, per-second build log rate |
| [0014_outbox_delivery_state.sql](../../packages/worker/migrations/0014_outbox_delivery_state.sql) | Durable delivery failure timestamp/reason and failed-delivery index |
| [0015_build_artifacts.sql](../../packages/worker/migrations/0015_build_artifacts.sql) | Digest-pinned artifacts unique per build/type/digest; indexes by build/digest |
| [0016_storage_attribution.sql](../../packages/worker/migrations/0016_storage_attribution.sql) | Read view combines every preparing/verified generation, attempted/active backup liabilities and provisional publishing/unknown renewals until actual generation replaces them; no physical deduplication |
| [0017_account_auth.sql](../../packages/worker/migrations/0017_account_auth.sql) | Immutable WorkOS-account identity binding; devices/state/session/rate-limit/event tables; verified email is an attribute, not account merge identity |
| [0018_access_control.sql](../../packages/worker/migrations/0018_access_control.sql) | Separates access owner from storage account; scoped roles, invitations, promotions; deletion/restore tombstones/history/cooldowns; no immutable content removal |
| [0019_public_handles.sql](../../packages/worker/migrations/0019_public_handles.sql) | One global account/workspace/reservation namespace; one active handle per entity; opaque defaults; reserved system names; immutable historical binding/no delete |

There are two `0007_` filenames and no tracked `0011_` migration. Do not rename applied history to cosmetically normalize numbering. Verify the actual Wrangler migration registry/order and existing deployments before any future schema plan. Some references are enforced by application guards rather than foreign keys: the release-generation pointer target, generation predecessor, resource-kind relations and `access_members.resource_id` scope polymorphism need explicit invariant tests. D1 `batch` rollback/`changes()`/trigger behavior are assumptions to validate in the local Worker runtime; existing [D1 parity tests](../../packages/worker/test/d1-parity.test.ts) target that boundary.

## Durable Object and cache map

[ObjectCoordinator](../../packages/worker/src/coordinators.ts#L10) is addressed as `catalog-v1` and owns the global canonical SHA mapping, object owners, repository membership/edges, commit parents, legacy repository list, deploy history/active records, domain/alias registry and alias receipts. First mapping wins by `INSERT OR IGNORE`; owner associations may be added independently. Content is fetched and verified before registering an object; catalog writes are separate from D1 admission/accounting.

[RepoCoordinator](../../packages/worker/src/coordinators.ts#L349) is addressed by `owner/repo` and owns refs, symbolic HEAD, ref-operation hashes and durable per-ref commit receipts. A synchronous DO transaction checks every expected old SHA before any ref changes, then records receipts. Public KV snapshots and catalog preview projections are rebuilt after authority commit; projection failure is surfaced as `committed_projection_pending`. DO receipts are authoritative; KV is not an authorization source. The `chunk-v1:<tx>` relay uses REPOS instances for bounded legacy chunk retrieval.

[DurableKV](../../packages/worker/src/core.ts#L5) serializes writes per key in process and persists last-write time in DO SQLite to respect KV per-key write pacing. That pacing can add latency on frequently rewritten projections. Source inspection alone gives no benchmark or safe bypass permission.

Public object access must prove a path from live public refs when an owner has restricted siblings. Current [reachability code](../../packages/worker/src/modules/access/legacy-read.ts) fetches all visited bodies, including sibling blobs, with a per-traversal 4,096-object/64 MiB budget. It does not carry one budget across requested SHAs/repositories/owners. The catalog already persists `object_edges`, suggesting a metadata-only optimization with explicit owner/repository proof and one request-wide budget.

## Product and lifecycle state machines

| Aggregate | Valid progression / evidence | Important unresolved boundary |
|---|---|---|
| Command | accepted → running → terminal succeeded/failed/cancelled; semantic key/request hash and nonce admission | Some async consumers update status without `result.status`; replay reads stored JSON |
| Reservation | held → settled with consumed > 0; held → released with consumed = 0; unique receipt | Expiry alone cannot release unknown external liability; no general automatic refund |
| Generation | preparing → verified after complete exact hash/size readback; immutable verified rows/contents | Readback is time-bound availability evidence, not paid receipt verification or future retention |
| Site release/channel | Immutable logical release; mutable physical generation and versioned channel | Renew physical generation without changing logical release/history; rollback retention is separate from billing |
| Renewal | Current prepared → publishing → verified; failures become failed or outcome_unknown | Existing jobs are permanently excluded from due scan; publisher staging is in memory; no durable resume/lease |
| Backup | prepared → attempted before publish; subsequent call reconciles; verified receipt → settle and terminal command | Current actor key checked but resource ACL not fenced at dispatch; runtime backup port absent |
| Build | queued/fetching/building/scanning/publishing → ready or failed/cancelled/expired; unknown retained | Trusted source verifier, builder, signer/publisher/registry required; cancellation is irreversible |
| Workload | Desired running/stopped with generation CAS; independent chain/lease/runtime observations | Desired state or deployment-found observation cannot prove ready, close or financial settlement |
| Recovery | enrolled independent revoked recovery key; pending → cancelled/finalized with 14-day time lock/admin gate | Finalization wrongly requires exactly one old active owner update |
| Device auth | pending → approved/denied, finite expiry; consumed OAuth state and scoped session | Key/IP rate limits and cleanup exist; global pending cap absent |

### Lifetime storage attribution: fixed product policy

Every verified generation continues to count historical registered content bytes, including generations no longer active or retained for rollback. Eight distinct 60 MiB generations contribute 480 MiB. Reusing a locator/digest does not eliminate a generation's charge. The active pointer and `rollback_retention_generations=3` do not authorize quota retirement. Unknown publication liabilities are provisionally attributed; actual registered successor generation replaces only its own provisional renewal row. This task does not propose deleting history, lowering attribution or changing this product decision.

Native DO Git registrations are absent from the current attribution view. They require a canonical accounting path before any enabled native writes can be called quota-consistent.

## Provider configuration, security and readiness

| Port / owner in source | Explicit requirements | Runtime wiring and current limitations |
|---|---|---|
| WorkOS / account-auth module | `CONTROL_DB`, `CONTROL_ENVIRONMENT`, `WORKOS_CLIENT_ID`, secret `WORKOS_API_KEY`, exact `WORKOS_REDIRECT_URI`, `AUTH_WEB_ORIGIN` | Pinned HTTPS token exchange with manual redirects, 15s timeout and 64 KiB JSON bound; no live auth assertion |
| Worker generation readback / product runtime | `IRYS_DEVNET_GATEWAY` trusted HTTPS origin; network `irys-devnet`; bounded read budgets | Runtime factory supplies only `verifyGeneration`; missing gateway leaves metadata available; stream SHA-256/size verification; no upload signer |
| Local native writer / provider package | Private `PERMAHUB_IRYS_CONFIG`; approved policy/version/byte/price caps; trusted receipt public keys; HTTPS RPC/gateway; independent upload key; private durable journal directory | Native writer journals signed bytes before upload, verifies receipt key/signature plus readback; no auto-fund or automatic unknown resubmit |
| Renewal HTTP port / Worker + provider service | Gateway, `RENEWAL_PUBLISHER_URL`, bearer `RENEWAL_PUBLISHER_TOKEN`, supplied SDK/policy in server | Existing Worker HTTP client lacks URL/redirect/deadline/body/schema hardening; server whitelist/digest defect; staged Map and direct SDK upload omit durable native writer safety path |
| Fullstack Preview / product admission | Trusted `admitPreview`, isolated chain, immutable image/provenance/pullability evidence, SQL policy guards, finite reservations/expiry/escrow | Runtime product factory does not supply it; missing policy/port returns explicit error, no ready claim |
| AppForge verify/backup | Trusted `verifyForge`, `backupForge`, bounded backup duration and approved storage policy | Interfaces and consumer implemented; runtime factory supplies neither; conditional ACL issue needs fixture coverage |
| Build pipeline / builds module | Trusted `BuildPipeline`: approved source verifier, scoped build authorization, immutable policy, reviewed HTTPS builder/recipes, publisher trust, registry reader | Root mounts `createBuildsRouter()` default without pipeline; scheduled build port is optional/injected, not built from Wrangler vars |
| Akash observation / Worker and adapter | `AKASH_OBSERVATION_ADAPTER`, isolated chain/source; adapter caller public keys, bounded transport, live authoritative binding lookup, trusted HTTPS gRPC, journal capacity | Missing adapter skips polling; deployment reads retain lease/runtime unknown unless evidence exists; optional lease query now in source |
| Akash execution / adapter SDK boundary | Explicit injected executor plus independent signer/sdk ports, matching sandbox chain, cleanup owner and bounded cap | Source contains fixture and `createSandboxLiveExecutor`; no concrete live signer/SDK implementation or bootstrap proven. README saying no executor is stale; do not treat interface existence as live acceptance |
| Outbox / cleanup | Optional `OUTBOX_EVENTS`, `WORKLOAD_CREDENTIALS` trusted ports | Missing adapters return skipped state; revoke marker only after successful port call; scheduled return metrics currently discarded |

No secret file, private key, runtime environment value or provider credential was inspected. Configuration names were read from tracked source and committed public configs only. None of these configuration facts prove that a deployed environment actually has a capability.

The renewal server's direct `tx.upload()` is a separate implementation from `NativeIrysStorage`: it checks receipt ID only and does not invoke the native writer's price/balance/trusted-signature/journal guarantees. This is an additional source-derived correctness/security gap to include in the renewal redesign, independently of the initial whitelist/digest blocker.

## Deployment profiles and verification orchestration

| Profile | Statically present | Missing / not established |
|---|---|---|
| [Default Worker](../../packages/worker/wrangler.jsonc) | Production-looking routes, remote KV binding, REPOS/OBJECTS and sqlite DO migration | `CONTROL_DB`, `CONTROL_ENVIRONMENT`, cron and provider configuration not declared; no static deploy validation gate in manifest |
| [Beta Worker](../../packages/worker/wrangler.beta.jsonc) | sandbox environment, D1, KV/DO, 5-minute cron, public WorkOS origin/client settings, observability | Secrets, trusted gateways/writers/pipelines and live acceptance not established by file |
| [Local Worker](../../packages/worker/wrangler.local.jsonc) | local environment, fixture D1/KV/DO and migrations directory | No live capability; intended test/dev binding profile |
| [Dashboard assets](../../apps/web/wrangler.beta.jsonc) / [landing assets](../../apps/landing/wrangler.beta.jsonc) | Separate static dist deployment names | Browser API/env values are build-time inputs; neither file proves correct API origin or live behavior |

[CI workflow](../../.github/workflows/validate.yml) orchestrates install, lint/format/typecheck, root tests, Rust, web/landing/CLI builds, local CLI lifecycle and both Playwright scopes. Actions use moving version tags rather than full SHAs. [Root test launcher](../../scripts/test.ts) runs shared/CLI/providers/builds Bun tests, then Node adapter tests, then Worker Vitest. It does **not** include web script unit files. [Worker Vitest configuration](../../packages/worker/vitest.config.ts) applies local tracked migrations through Cloudflare's pool. The browser and build scopes remain separate.

[Biome configuration](../../biome.json) is an explicit allowlist with a small enabled rule set; no comprehensive whole-repo lint claim follows from a successful run. [CLI lifecycle launcher](../../scripts/cli-lifecycle.ts) isolates HOME but inherits XDG variables; a read-only-parent/no-outside-write regression is required. Test isolation must also strip provider capability variables rather than inheriting approved live config accidentally.

## Simplification candidates for root plan

Candidates are hypotheses for characterized refactors; none authorize mass deletion.

| Candidate | Evidence / complexity removed | Required preservation evidence / risk |
|---|---|---|
| One durable native publication implementation | Renewal server duplicates signing/upload/readback concerns but omits native writer journal/receipt/price safeguards | Contract loopback, fault injection at every prepare/publish/persist boundary; one durable operation identity; preserve separate publisher trust boundary |
| One Git write admission/accounting path | v1 DO register, v2 alias register and Rust upload have different quota/ACL/effect ordering | Admission reservation before fake upload; flag matrix, old-client compatibility, duplicate SHA/partial push/crash/1,600-object properties |
| Share outbox lease/retry primitives | [delivery](../../packages/worker/src/modules/control-plane/delivery.ts) and [consumers](../../packages/worker/src/modules/control-plane/consumers.ts) independently implement claim/retry; `failed_at` filtering differs | Characterize both policies, preserve capped failure/lease fencing; generic helper must not erase domain effect semantics |
| Shared signed-router transport/error wrapper | Control/access/product/build routers repeat no-store/query rejection/auth/bookmark/error JSON | Golden HTTP status/header/schema tests; preserve BuildError and recovery/bootstrap exceptions |
| Canonical repository-name contract | Product API accepts mixed case/dot/underscore/100 chars while Git parsers support lowercase hyphen/63 | Differential TS/CLI/Rust generator; retain old safe reads; do not silently rename existing repositories |
| One SHA-256 conversion boundary per protocol | Bare product/bridge hashes versus prefixed provider/build digests; renewal lacks conversion | Explicit wire-schema tests; do not conflate Git SHA-1 or alter existing v2 signatures |
| Explicit terminal command-result projection | Async consumers update status separately from stored result; replay trusts result JSON | Characterize accepted→terminal replay, error/outcome metadata; consolidate result transition helper |
| Shared browser DOM/form helpers | Workspace locally reimplements element/error/date helpers already present in UI module; product scripts repeat paging/state patterns | Browser characterization focus/ARIA/authorization scope; avoid deleting product-specific state guards |
| Keyed partial resource loader | Resource index is one mutable list plus global success/error; Promise.all loses per-scope results | Per-project success/error/stale identity model, abort/out-of-order/context-switch properties; measured network/render baseline |
| Metadata graph traversal | DO already stores edges but private/public reachability downloads all blob bodies repeatedly | Request-wide object/byte/round-trip budgets, authenticated ownership proof, shared/private sibling security tests before performance comparison |
| One package boundary for CLI provider imports | CLI imports provider source via relative path without manifest dependency | Compiled CLI isolation/build characterization; inspect downstream packaging before deleting dependency/exports |
| One provider capability/readiness model | Runtime optional ports and UI notes diverge from stale provider README | Configuration-only versus fixture versus live evidence must remain distinct; no success from presence of a port alone |

No LOC deletion, dependency removal, complexity reduction or speedup is claimed here. Measurements and consumer discovery belong to the root simplification/performance work.

## Missing assumptions and how to close them

| Assumption ID | Classification | Missing evidence / required action |
|---|---|---|
| A-01 | Runtime semantics unverified in this task | Run D1/DO fixtures for batch atomicity, SQL CHECK/changes()/RETURNING, triggers, session ordering and concurrent CAS; deployed database parity remains separate |
| A-02 | Deployment configuration unverified | Inventory actual deployment environment/bindings/secrets/migration registry and validate statically; no deployment authorized |
| A-03 | Provider evidence absent | Independent receipt trust/gateway/network retention, signer custody, sandbox chain/provider/registry/builder lifecycle not live-verified; keep capability unavailable until controlled acceptance |
| A-04 | Cross-store consistency limitation | D1 and DO/provider cannot transact together; define irrevocable reservation/capability semantics and durable reconciliation instead of promising instantaneous revocation everywhere |
| A-05 | Product semantics clarified | Lifetime storage is fixed. Transfer retains old owner as admin; deny only after current write permission is removed unless product policy explicitly changes |
| A-06 | Compatibility consumer inventory incomplete | Identify installed CLI/helper/client/API consumers before retiring legacy writes or tightening existing metadata name acceptance; preserve safe historical reads |
| A-07 | Coverage discovery only | Existing tests were read/searched, not run by this task; root baseline supplies current results; no property framework or formal-model evidence was found in inspected source |
| A-08 | UI runtime unverified | Exercise mobile sizes, keyboard/focus, IME, partial API faults and storage persistence copy; source inference alone cannot certify WCAG or physical IME behavior |
| A-09 | Performance unmeasured | Profile D1/view scans, global catalog, KV pacing, Git traversal and dashboard loader on repeatable fixtures; no latency/speedup assertion from this map |
| A-10 | Evidence retention policy incomplete | Outbox/audit/observation and adapter inbox journals grow; preserve immutable evidence and idempotency tombstones until an approved export/compaction policy exists |

The architecture's strongest reusable core is D1-fenced signed admission and explicit provider evidence. The most consequential divergence is legacy/native Git and renewal publication bypassing that same authority/journal/accounting discipline. The remediation should join each business invariant to one implementation while preserving the distinct trust boundaries above.
