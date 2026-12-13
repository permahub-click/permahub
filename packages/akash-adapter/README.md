# Akash Sandbox adapter

Narrow Node service library, pinned to `@akashnetwork/chain-sdk@1.0.0-alpha.46`. Only this Node package imports the SDK; Workers use JSON. This package implements authenticated deployment **reads**, a persistent operation/inbox journal, and honest blocked lifecycle receipts. It has no wallet, private chain key, transaction/broadcast, source build, manifest submission, shell, generic RPC or provider proxy route.

Creation, update and stop remain blocked with `503 POLICY_UNCONFIGURED`. There is no effect executor or implemented signer integration; setting an environment variable cannot enable it. A separate approved environment, numerical policy, authenticated independent signer service capability, serialized signer journal/sequence lane, owned lease/provider transport, confirmation and cleanup implementation are required before enabling lifecycle operations. A query does not deploy anything. Mainnet is rejected both at admission and at SDK chain identity preflight.

## Integration

Exports: `createAdapter`, `createAdapterServer`, `SqliteJournal`, `createSdkReader`; protocol constants, validators and canonical authentication helpers are available through `@permahub/akash-adapter/protocol`. Type declarations describe the public protocol and service ports. The parent owns root workspace registration and the root dependency lock. Package-local development installation used `npm install --workspaces=false --ignore-scripts --package-lock=false`; it did not change the root manifest or lock.

`createAdapter({ config, journal, reader, authorize })` returns a Fetch handler. `createAdapterServer(handler, limits)` bridges it to a Node HTTP server. Bind it behind an internal TLS ingress; no listener is opened by importing this package. Keep its durable volume in an access-controlled directory. SQLite uses WAL, `synchronous=FULL`, mode 0600 on the database, and atomic inbox/intent admission. Parent directory permissions and encrypted volume/backup operation belong to the operator. Never restore an old journal and enable future effects without reconciling all external identities. SQLite local disk is not replicated multi-host storage.

All bounds are mandatory operator-supplied **technical** settings, not Permahub Free quotas: `maxRequestBytes`, `maxCredentialTtlMs`, `maxClockSkewMs`, `maxInflight`; journal `maxOperations`/`maxInbox`; server connection/header/body time bounds; SDK `timeoutMs`/`maxResponseBytes`. No default chain/provider/registry/policy/quota is supplied. Journal capacity fails closed and retains operation tombstones; there is no automatic idempotency pruning. Provide `allowedChainIds`, `registryHosts`, `platforms`, and `callerPublicKeys` (Ed25519 SPKI PEM public keys).

`authorize({ command, credential, path })` is a mandatory trusted, bounded-time authoritative lookup. It must check live caller/key status, account/resource ownership, policy/reference, desired generation and pinned digest on every request, including replay/status reads. It returns an owned binding `{account_id,chain_id,desired_generation,image_digest,deployment?:{owner,dseq}}`, or null. Never derive the binding from user input, an owner string alone, or cached authorization. The adapter checks that binding against each observation query. An absent approved binding/transport returns an unknown error. No chain/provider/environment was selected by this implementation.

### Existing provider client route

`POST /v1/observations/query` exactly accepts `ObservationQuery` from `packages/providers/src/akash.ts`:

```json
{
  "schema_version": 1,
  "operation_id": "op_fixture",
  "workload_id": "work_fixture",
  "desired_generation": 1,
  "network": "akash-sandbox",
  "chain_id": "isolated-fixture-1",
  "image_digest": "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
}
```

The chain ID above is a local fixture name, not a configured or approved environment. A 200 response is a `ProviderObservation` with the same identity fields and `observed_at`, `chain`, `lease`, `runtime`, and verified `deployment_id`. Only deployment existence/state is queried currently, so lease and runtime remain `unknown`; there is no ready/healthy/closed-lease inference or endpoint assertion. `chain:confirmed` here means deployment found on the verified chain, not proof an adapter transaction succeeded. On unavailable/ambiguous reads: `503` and `{error:{code,message,retryable:false,outcome_unknown:true,request_id,operation_id}}`. The existing provider client converts 5xx to its own unknown observation. It never receives a fake empty log stream or deployment success.

Each fresh request ID polls again; an exact replay can return its recorded observation. After an unknown outcome or crash during read, reconciliation performs only the chain query. Observation journals use a separate `observation:<operation_id>` namespace so the same logical operation can also have a lifecycle receipt. The requested operation/generation/digest identity is immutable for that observation journal.

### Authentication

Both routes require `Authorization: Bearer <base64url(JSON credential)>`, `Content-Type: application/json`, and `X-Request-ID` (a unique bounded identifier). The existing `AkashSandboxClient` credential callback returns this token. Its caller prepares a credential for the known query through a closure or trusted credential broker; no provider-client edit is necessary. Request IDs are persisted with caller key and semantic body hash; reuse with different content is rejected. Identical delivery is idempotent.

Credential fields are exactly `{key_id,audience,account_id,workload_id,operation_id,issued_at,expires_at,signature}`. Audience is `permahub:akash-adapter:v1`; timestamps are ISO UTC with milliseconds. Signature is Ed25519 base64url over `authenticationBytes(body, credentialWithoutSignature, exactPath)`. That helper domain-separates and binds POST, exact route, sorted canonical claims and body SHA-256. The adapter has **public verification keys only**; the calling service or broker signs. The token cannot move between routes, resources or bodies. Do not sign a generic bearer token or put a private key in adapter configuration. Do not log bearer tokens. TLS is mandatory in deployment.

### Lifecycle/status route

`POST /internal/akash/v1/commands` accepts the provider `PreviewCommand` fields (`create_preview`, `update_preview`, `stop_preview`) with strict required/unknown field validation. Image input must use `approved-registry/repository@sha256:<64 lower hex>`, matching digest, configured platform and `spec_<owned immutable reference>`; references are never fetched as URLs. Update/stop use `deployment_ref`, matching the provider contract. An authorization reference is an opaque server lookup identifier, never signer key material or a bearer capability.

The extra `operation_status` kind accepts just common command fields and returns a scoped durable lifecycle receipt. Accepted or blocked never means successful external deployment. Current lifecycle results are always blocked and never `succeeded`; even cleanup is not fabricated. Expired requests cannot initiate effects. Missing entitlement must not be confused with proof that an existing workload stopped.

## Published artifact verification (2026-12-04)

Registry metadata: [alpha.46](https://registry.npmjs.org/@akashnetwork%2fchain-sdk/1.0.0-alpha.46), [tarball](https://registry.npmjs.org/@akashnetwork/chain-sdk/-/chain-sdk-1.0.0-alpha.46.tgz). `alpha` tag resolves to this version; `latest` points to older alpha.0. Exact pin avoids both moving tags. Published SHA-512 was recomputed over downloaded bytes and matched:

```text
sha512-mLD6rX8+yBrPQy2VeOtZFPHWDHCNm7FFUv9lQlpgOZFrDYw9qiU/MCSMKSv1C+LMJ+FzN25peCWyi/aH7EGrZw==
```

Artifact metadata reports gitHead `39c4bd692a05593faea2b8caa4768b6dba371c66`, rather than the architecture's previously inspected `cdf4a238…`. Its package manifest at the reported Git commit also reports alpha.46. The two tarball source-map `sourcesContent` files used for the query factory/transport match the official repository at the reported gitHead byte-for-byte:

| Official source path under `ts/src`         | SHA-256                                                            |
| ------------------------------------------- | ------------------------------------------------------------------ |
| `sdk/chain/createChainNodeSDK.ts`           | `33d3819327cf68b2d62a4cc7cc1a9110476684bb455ba36263c7591e3a73da3d` |
| `sdk/transport/grpc/createGrpcTransport.ts` | `e1c30e9ac7da6cef054a31cd8528057ee7f9252728bb0b1f87b405b15fc182ec` |

This is limited source correspondence and tarball integrity evidence, not a full supply-chain audit or verification of npm provenance signatures. Engine range is `>=22.18.0 <25`; tests ran Node 24.22.1. Public exports are `.`, `./web`, `./private-types/*`; root `createChainNodeSDK` and `createProviderSDK` were loaded from the installed package's public CJS entry with `createRequire`. Production code uses only the root factory. Test fixtures use the public generated codec export to exercise actual gRPC framing/decoding. Old `./chain` and `./provider` imports from alpha.0 are not used.

The reader supplies no SDK `tx` option, sets `retry.maxAttempts:0`, transport response-byte limit and absolute call deadline, verifies latest-block chain ID/height before deployment lookup, and validates returned owner/dseq/state. It exposes no native SDK object to callers. Only operator-configured HTTPS gRPC origins are accepted. Network isolation/egress rules must restrict that trusted origin; caller input cannot override it. No chain endpoint or provider was probed, no wallet was created, no funds or transactions were requested, and provider authentication/log/manifest/lease APIs remain unverified and unsupported.

## Verification

Run `npm test`, `npm run check`, and `npm run typecheck` from this package (TypeScript compiler comes from parent tooling). All 14 tests passed, including the actual unchanged provider client loaded from its source and exercised against this handler. Tests cover persistent restart/replay, query-before-transport ordering, unknown recovery by read, current authorization, scope/tampering/replay rejection, strict payload and immutable image validation, Mainnet rejection, journal capacity rollback, blocked lifecycle and an actual installed alpha.46 SDK HTTP/2 gRPC loopback fixture. The local fixture is the only non-TLS SDK transport, constructed in the test directly; production factory rejects it. Syntax checks and declaration typechecks are separate; runtime implementation is JavaScript and is not claimed to be statically typechecked. This is not a Sandbox/provider deployment acceptance test.

## Journal capacity and local snapshots

Read `journal.capacity()` from a trusted maintenance process. The returned operation and inbox counts include all retained records. Track each against its configured limit. Plan additional capacity before either fills. Existing request replays remain possible at capacity, but new request IDs can still need inbox space.

For local maintenance, pause writers and call `journal.exportSnapshot(parent)` with an existing private directory on a trusted volume with sufficient free space. This synchronous operation runs SQLite `VACUUM INTO` inside a fresh subdirectory and returns the file path. Treat the copy as sensitive. Restrict access and check integrity and replay behavior before relying on it. It preserves the operations and inbox, including unresolved outcomes. Compaction can reclaim unused pages in the copy. It does not reduce logical counts or authorize deleting or replacing the source. This export covers the adapter journal only. D1 evidence and outbox history remain separate.
