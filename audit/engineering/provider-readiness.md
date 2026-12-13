# Production preflight and provider evidence

**2026-12-13 · Phase 3 · NOT READY**

| Finding | Original severity | Local result | Remaining blocker |
| --- | --- | --- | --- |
| PH-REL-004 | High, potential deployed impact | VERIFIED for the package deploy guard and local Worker smoke | The production profile is incomplete. Its deployed state is unknown. |
| PH-FUNC-001 | High | BLOCKED for live lifecycle. Static diagnostics and controlled fixtures are available. | Approved infrastructure, policies, operators, scoped credentials and independent live evidence are missing. |

## Production guard

The former Worker package command directly invoked Wrangler. The [guard](../../packages/worker/scripts/production.ts) checks the top-level [production profile](../../packages/worker/wrangler.jsonc) before launching the package-local Wrangler against that same absolute path. It accepts no extra arguments or `CLOUDFLARE_ENV` override. Parsing, reading or validation errors stop execution with a nonzero status. Errors contain fixed field names. Local and beta profiles remain unchanged.

```sh
bun run --cwd packages/worker preflight:production
bun run --cwd packages/worker readiness
bun run --cwd packages/worker test:preflight
```

The first command returned **1**. Eight requirements failed in the Phase 4 working copy. They were `GIT_READ_LIMITER`, `CONTROL_DB`, `CONTROL_ENVIRONMENT=production`, a maintenance cron, `WORKOS_CLIENT_ID`, `WORKOS_REDIRECT_URI`, `AUTH_WEB_ORIGIN` and the `WORKOS_API_KEY` declaration in `secrets.required`. The sign-in requirements follow the [auth configuration](../../packages/worker/src/modules/account-auth/service.ts) and [deployment guide](../../CLOUDFLARE-AUTH-DEPLOYMENT.md). No production IDs or credentials were generated. The gate also checks the Worker name and entrypoint, dedicated D1 and KV resources, local Durable Object bindings, conflicting variables, legacy fallback, public system owner syntax when supplied, and optional gateway settings. Production Devnet writes and renewal remain blocked pending independent live evidence and review. Unconfigured external product ports can coexist with a metadata-only control plane.

The guard checks secret **names**. Installed Wrangler 4.168.0 supports required inherited secrets at deploy time. No secret lookup was run. A static pass establishes neither a remote resource's existence nor a correct migration version, route, secret value, cron cadence or provider health. Cron checks use Bun's five-field parser. Cloudflare acceptance and observed execution require separate verification. Direct Wrangler use and out-of-band changes remain outside this package guard. Use a reviewed, immutable checkout for a release. The test suite uses an injected callback in place of a deployment.

## Provider failure matrix

The [operator diagnostic](../../packages/worker/src/modules/provider-readiness.ts) reports **three** `POLICY_UNCONFIGURED` and **six** `DEPENDENCY_UNAVAILABLE` ports on the default profile. Its exit code describes report generation. It always reports `liveVerified: false`. A complete set of supported static declarations can reach `CONFIGURED_UNVERIFIED` at most. No external service, D1 policy row, secret value, journal, signer or balance is queried. Ownership below names the responsible implementation boundary. Named operational owners require assignment before live use.

| Port and code owner | Configuration, policy and credentials | Bound and fault behavior | Evidence to observe before completing an operation |
| --- | --- | --- | --- |
| [Irys readback](../../packages/worker/src/modules/products/readback.ts) | Operator-trusted native `IRYS_DEVNET_GATEWAY` over HTTPS. Public GET needs no secret. | 30 s per generation, 64 MiB default. Reject redirect, truncation, byte excess and digest mismatch. Retry reads of the same immutable identity. | Exact path set, lengths and SHA-256 in `product_readback_evidence`. Receipt verification is explicitly separate. |
| [Native Irys writer](../../packages/providers/src/storage.ts) | Worker Git opt-in and gateway. Outside Worker, `PERMAHUB_IRYS_CONFIG`, owned signer, RPC, receipt keys, price/byte caps, balance, private durable journal. | 30 s SDK transport and readback limits. No global deadline proven. On ambiguous upload retain locator and liability. Never retry by minting a new operation. | Durable transaction, trusted receipt signature and exact bytes. No legacy write fallback. |
| [Renewal](../../packages/worker/src/modules/products/renewal-port.ts) and [publisher](../../packages/providers/src/renewal-server.ts) | Native gateway, HTTPS `RENEWAL_PUBLISHER_URL`, `RENEWAL_PUBLISHER_TOKEN`, approved storage meter, separate signer and journal. | 30 s per request by default. Back off known pre-effect failures. After publication intent use `/status` and readback only. Escalate unresolved work by eight attempts or earlier on missing evidence. | Check job state, `next_run_at`, lease and manual attention. Match staged identity, receipt, readback and guarded active pointer. Retain historical attribution. |
| [Builder](../../packages/worker/src/modules/builds/domain.ts) | Trusted `BuildPipeline`, bounded policy and concurrency, owned source, reviewed recipe, scoped capability and builder credential callback. | `requestTimeoutMs` from approved policy. Keep reservations on ambiguous submit. Query or cancel the same job during reconciliation. | Check dispatch phase, operation and observation sequence. A queued build is only an accepted request. |
| [OCI publisher and registry](../../packages/builds/test/provenance.test.ts) | Configured repository, independent provenance signing key, trusted public key, scanners, retention and scoped pull credentials. | Bound credential lookup, digest reads and body size by approved policy. Reject stale or inconsistent evidence. Re-read immutable digest on transport failure. | Verify signature, job binding, manifest and every blob before recording a build artifact. |
| [Akash](../../packages/providers/src/akash.ts) and [adapter](../../packages/akash-adapter/test/adapter.test.mjs) | Isolated approved chain, provider, signer, authenticated transport, trusted observations and scoped cleanup. | HTTP client uses 15 s observe and 30 s command limits. Injected ports still need verified deadlines. Ambiguity requires read reconciliation. | Correlate operation, tenant, generation, chain, lease, runtime and endpoint. Monitor unknown states and outstanding credential revocations. |
| [Fullstack Preview](../../packages/worker/src/modules/products/domain.ts) | `admitPreview`, approved Preview credit, finite escrow, digest evidence, registry and Sandbox capability. | No default injected transport or verified deadline. Admission without policy or adapter stops. Reconcile by desired generation. | Observe deployment state separately from release metadata. Confirm expiry, stop and scoped cleanup. |
| [AppForge verification](../../packages/worker/src/modules/products/runtime.ts) | `verifyForge`, scoped registry or reference reads, immutable release manifest. | No default injected verifier or verified deadline. Missing or inconsistent proof blocks verification. Recheck referenced bytes. | Require `forge_verifications` bound to release and manifest before linking Preview. |
| [AppForge backup](../../packages/worker/src/modules/products/forge-backup.ts) | Verified references, `backupForge`, trusted publisher, approved storage meter, reservation TTL and outbox consumer. | No default injected publisher or verified deadline. Reconcile attempted work by the same operation ID. Preserve unknown liability. | Match scope, locator, digest, size and evidence in `forge_backups`. Track attempted jobs separately from terminal results. |

## Local verification

Bun 1.4.2, Node 24.22.1, Vitest 3.2.7. Processes used temporary HOME and separate XDG config/cache/data directories. Worker tests disabled Wrangler metrics and used local Miniflare with tracked migrations. Provider tests used local fixtures, controlled transports or loopback. No provider account, deployment, funding, production migration or real signing key was used.

| Command | Observed result |
| --- | --- |
| `bun run --cwd packages/worker test:preflight` | 10/10, 579 assertions. The bounded model enumerates all 511 incomplete subsets of nine required top-level sections. The deploy callback ran zero times for these. Separate checks cover a complete fixture, target overrides, misdirected resources, cron syntax, redaction, shadowed bindings and status propagation. |
| `bun run --cwd packages/worker test test/provider-readiness.test.ts test/consumers.test.ts test/builds.test.ts test/products.test.ts test/storage-renewal.test.ts test/renewal-port.test.ts test/scheduled-consumers.test.ts` | Preflight reruns first. Vitest 97/97 including four new tests. All eight gateway/URL/token presence combinations match runtime port construction with synthetic values. Local HTTP serves the Worker and reports login unavailable. Scheduled cleanup removes an expired rate-limit fixture and preserves a current one. |
| `bun --no-env-file test --timeout 30000 ./packages/providers/test ./packages/builds/test` | 98/98 after creating `/tmp/opencode` as in the root launcher. First attempt 97/98 due to missing directory in the standalone storage journal fixture. SDK used its JavaScript bigint fallback. Includes receipt loss, restart, concurrency, timeout, digest and provenance fixtures. |
| `node --test packages/akash-adapter/test/*.test.mjs` | 18/18. Includes fixture dispatch, durable ambiguity across restart, deduplication, blocked lifecycle, read reconciliation and generated gRPC codec against local HTTP/2. |
| `bun run --cwd packages/worker typecheck` | Passed. Scripts also passed strict standalone TypeScript with `--types @cloudflare/workers-types,bun` in that order. Reversing type order hid Worker `Crypto.DigestStream` in the combined check. |
| Biome format and lint on the four new TypeScript files | Passed using project rules with the path allowlist removed in a temporary config. No repository lint settings changed. |

The [preflight tests](../../packages/worker/scripts/production.test.ts) and [Worker tests](../../packages/worker/test/provider-readiness.test.ts) are now included in the existing Worker test script. These tests supply bounded and fixture evidence. No formal proof or live sandbox verification is claimed.

## Outstanding release evidence

Production needs reviewed resource IDs and login configuration, a migration and backup review, secret availability, operator approval, and independent HTTP, signature-environment, binding and scheduled-execution checks on the intended target. Provider activation additionally requires approved bounded policies, scoped transports, independent signers and a controlled sandbox exercise that covers lost acknowledgements, reconciliation, immutable evidence, cleanup and billing. Until those checks exist, record live readiness as **BLOCKED**.
