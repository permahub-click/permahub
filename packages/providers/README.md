# Native storage and Sandbox boundary

This package adds real SDK calls, runtime validation and controlled contract tests. No provider write, wallet creation, funding, transaction, builder provisioning or production request was performed. All three root architecture/design artifacts were read in full and left unchanged.

## Published Irys artifacts verified on 2026-12-04

The downloaded tarballs' SHA-512 digests matched npm registry metadata and the package-local `package-lock.json`:

| Artifact                    | Integrity                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------- |
| `@irys/upload@0.0.15`       | `sha512-VS1ieI8Hipv7F/odL2rDfn0S9VCwj3GFhROI8el0RjzpcaXCobezP0V4yuvppyB+E4Oiu6xQTXooaIBh/S7xPA==` |
| `@irys/upload-core@0.0.10`  | `sha512-E7kCNSOTPqwBbnd2wnnklPrR0HtLnENmu5NVhgs+B9cUeyN9AcvzRDOJLKNmYS6q514bDwb/PUgB+vP/070now==` |
| `@irys/upload-solana@0.1.8` | `sha512-pJyG8uJ3NIpbIGDA9hYRHij5xF1DrU0QMa4i2mVJlYwbSdQfNdcJ8SdT4ZsrTh1g/+OWMzbo2l/ziMY1Js9HGA==` |

These packages expose `Uploader`, `Solana`, and `BaseNodeIrys` through their declared exports. Actual import/constructor smoke passed on Node v24.22.1. Bun v1.4.2 also loads the SDK and runs its real receipt verifier against a locally signed RSA fixture and a tampered fixture. The optional bigint native binding is unavailable with install scripts disabled; the published module reports using its pure JS fallback. No native upload signer was initialized in these smoke tests. The packages declare no Node engine range; this package intentionally targets the architecture's Node boundary (`>=22.18.0 <25`), with only the observed runtime claimed tested.

The SDK's published builder implements `.withWallet(...).withRpc(...).devnet()`. Core maps `devnet` to `https://devnet.irys.xyz`; Solana uses `/tx/solana`. `connectNativeDevnet` supplies the separately provisioned upload key as Solana's 64-byte secret-key format after verifying the Ed25519 seed/public-key pair. It never receives the API identity key from the bridge, creates a key, calls `fund`, or sends a Solana transaction. No Ethereum/token/chain alternative was selected.

`NativeIrysStorage.publish(operation, bytes, sha256Digest, tags)` signs a transaction, enforces the zero-spend small-upload envelope limit (or checks price and balance only for an explicitly nonzero operator policy), then durably journals the signed bytes/ID before upload. It verifies receipt ID, an independently configured trusted Devnet receipt public key, and the actual SDK signature; then reads the configured native gateway and checks exact length/SHA-256 before returning `VerifiedWrite`. The SDK currently retains `Bundlr` as its receipt-signature domain separator; using that SDK verifier is format compatibility, not a Bundlr write fallback. SDK receipt fields do not sign a network label, so endpoint selection and the trusted receipt-key configuration are essential. A receipt is not finality, an availability SLA or a retention guarantee.

Ambiguous upload, receipt, readback or journal-completion failures return `ProviderError` with `outcome='unknown'` and the native locator. The journal retains signed bytes and blocks duplicate operations. A matching verified journal returns local evidence without loading the signer or SDK. Prepared entries only allow receipt lookup, signature verification and readback. The helper command `storage-reconcile` also rejects missing entries before signing. Never mint a new operation to bypass an unresolved upload.

Prepared JSON has a 256 KiB read and write limit. The largest free envelope is 100,000 bytes, which encodes to 133,336 Base64 bytes. Fixed v1 metadata fits in the remaining 128,808 bytes. Configuration, key and receipt files retain a 64 KiB cap. The free uploader coordinates new claims through one SQLite gate per private journal at 250 ms intervals. This local pacing cannot enforce a provider quota shared across hosts or prevent a provider from charging a funded account. Use a dedicated unfunded upload identity.

Git permits use a width of max(2, ceil(n/100)) for n new objects. For 0 ≤ n ≤ 1,600 the width is at most 16 and 100 windows always cover n objects. Previously issued windows retain their original membership. An interrupted push only registers complete batches with validated mappings. A closed push can settle storage usage but cannot commit refs. Missing receipts or incomplete batches retain the unresolved liability. A 404 alone never releases a claim.

## Local CLI/Rust contract

Parent-owned CLI dispatch calls exported `storageUpload(value)` from `packages/cli/src/upload.ts` for `permahub storage-upload`.

```json
{
  "version": 1,
  "content_base64": "AQ==",
  "content_sha256": "<64 lowercase hex>",
  "tags": { "Git-SHA1": "<original Git SHA-1>" }
}
```

After complete receipt and readback verification only:

```json
{
  "version": 1,
  "backend": "irys",
  "network": "irys-devnet",
  "id": "<43-character transaction ID>",
  "content_sha256": "<64 lowercase hex>",
  "verified": true
}
```

Unknown fields are rejected. The bridge derives an operation ID from digest and canonicalized tags, accepts no key/RPC/endpoint, and never treats an API seed as a storage key. Parent dispatch owns bounded stdin, redacted errors, nonzero exits and no unrelated stdout. Rust must invoke a fixed executable/argv without a shell, verify all response fields and hashes, retain explicit backend/network on mappings/chunks, and preserve Git SHA-1 semantics.

A separate process entrypoint `bun packages/providers/src/uploader-process.ts` accepts the more explicit `{schema_version:1,operation_id,network:'irys-devnet',content_base64,content_sha256:'sha256:…',tags}` protocol. It emits `{schema_version:1,status:'verified',result:VerifiedWrite}` or `{schema_version:1,status:'blocked'|'outcome_unknown',error:{code,message,retryable:false,locator?}}`, with nonzero error exit. It bounds stdin to 96 MiB independently of the operator's smaller approved policy. Requests must come from a trusted local OS process; this is not a public upload server or spending authorization service.

`PERMAHUB_IRYS_CONFIG` must name an owned private regular JSON file with these fields:

```text
policy: {network:'irys-devnet', policy_version, max_bytes, max_price_atomic,
         receipt_public_keys:[independently verified key], gateway:approved HTTPS native gateway}
rpc_url: approved HTTPS Solana Devnet RPC
upload_key_file: absolute path to an owned private, separately provisioned storage signing key
journal_directory: absolute path to an owned 0700 directory on a durable local filesystem
```

The storage signer file is v1 `{version:1,algorithm:'ed25519',private_key:<seed hex>,public_key:<public hex>}` in a private owned regular file. The CLI unlocks its dedicated v2 encrypted `upload-key.json` locally through a restricted callback; the API identity key is never used as the storage signer. Standalone provider processes still require a v1 signer or an explicitly injected local unlocker. Provisioning and custody of a native upload signer remain an operator gate. Directory ancestors must be operator-controlled; this is not designed for untrusted shared writable filesystems. Do not delete journals to retry unknown effects.

## Locator/read compatibility and blockers

Exports `StorageLocator`, `parseLocator`, `encodeLocator`, `decodeLocator`, `readStorage`, `NativeIrysStorage`, `NativePolicy`, `VerifiedWrite`, `WriteJournal`, `ProviderError`, and `sha256` from `src/storage.ts`.

Native locator object: `{backend:'irys',network:'irys-devnet',tx_id}`; serialized string: `irys:devnet:<id>`. Explicit legacy object: `{backend:'legacy-arweave',network:'arweave',tx_id}`; unmarked historical strings decode as legacy only. `readStorage` selects exactly one configured gateway and validates SHA-256; it has no write method or cross-network fallback. New CLI chunk entries carry explicit native strings. CLI static `Module:'Deploy'` uploads fail before network I/O with `NATIVE_ACTIVATION_UNAVAILABLE`; the current v1 path manifest/activation protocol cannot preserve native network/readback guarantees. Parent's Worker/Rust integration may instead use bare transaction IDs plus explicit backend/network metadata consistently for every chunk.

Current official docs say Devnet retention is approximately 60 days, not a guaranteed SLA. They document generic retrieval as `GET https://gateway.irys.xyz/:transactionId`, without establishing a separate usable Devnet read API. Public GETs to `https://devnet.irys.xyz/info` and `/price/solana/1` returned HTTP 403 in this environment. Therefore the trusted Devnet receipt key, usable gateway/readback, upload balance, approved numeric write/sponsorship policy and live Devnet capability remain unvalidated. No fallback is enabled. The 56/day-52 renewal policy remains a control-plane responsibility.

Sources: [current quickstart](https://docs.irys.xyz/onchain-storage/quickstart), [networks](https://docs.irys.xyz/onchain-storage/mainnet-devnet), [bundlers](https://docs.irys.xyz/onchain-storage/bundlers), [downloading](https://docs.irys.xyz/onchain-storage/downloading), npm registry version metadata and downloaded artifacts for the three pinned packages.

## Akash exports and unresolved runtime

`src/akash.ts` exports `SandboxEnvironment`, `PreviewCommand`, `ObservationQuery`, `ProviderObservation`, `ObservedResult`, `validateSandboxEnvironment`, `parsePreviewCommand`, `parseObservationQuery`, `parseProviderObservation`, and `AkashSandboxClient`.

Environment requires explicit approved Sandbox network/chain/approval, a trusted HTTPS adapter origin, and approved registry hosts/platforms. Commands reject Mainnet, unknown fields, expired authorization, mismatched OCI digest, mutable tags, unsupported registry/platform, and arbitrary specification URLs. This validates contract syntax, not tenant ownership, signer approval or finite sponsorship policy; those must be independently enforced at admission and signing. No command is transmitted by this client.

The authenticated read-only client POSTs to `/v1/observations/query` at the configured adapter origin, binds response operation/workload/generation/network/chain/image digest, validates independent chain/lease/runtime states and required readiness evidence, and rejects forged/malformed successful responses. Unreachable adapters produce explicit independent `unknown` states. Observation and endpoint timestamps are retained; consumers must apply their approved freshness policy. The client does not fetch a returned tenant endpoint, manufacture an endpoint check, or expose a broadcast/sign/wallet/exec endpoint.

The npm `latest` tag resolves to `1.0.0-alpha.0`, but the explicitly reviewed `@akashnetwork/chain-sdk@1.0.0-alpha.46` is published. Its downloaded tarball matches `sha512-mLD6rX8+yBrPQy2VeOtZFPHWDHCNm7FFUv9lQlpgOZFrDYw9qiU/MCSMKSv1C+LMJ+FzN25peCWyi/aH7EGrZw==`, declares Node `>=22.18.0 <25`, exports ESM/CJS and `/web`, and includes Node gRPC/provider mTLS certificate/key types. Registry `gitHead` is `39c4bd692a05593faea2b8caa4768b6dba371c66`, different from architecture-reviewed source `cdf4a23806a6b17c7b120c7b9ea4677688b91831`; source correspondence is not established. No chain-sdk dependency/runtime/protobuf call or provider chain request was executed. An approved isolated Sandbox chain/provider, transport/cert/auth/status/log/manifest/close capability and independent signer remain blockers. This package intentionally installs no Akash transport graph into Workers.

Validation: `PERMAHUB_KEY_PASSPHRASE=provider-test-fixture-only bun test packages/providers/test packages/cli/src/cli.test.ts` passed 26 tests/153 assertions; providers TypeScript check passed. Fixtures are synthetic and never establish live provider success. No builder or registry vendor was chosen.

## Free Git uploads on beta

The CLI defaults to a zero-spend Devnet configuration: at most 95,000 payload bytes per upload, 90,000-byte Git chunks, and at most 100,000 bytes for the entire signed DataItem including tags and signatures. A zero-spend policy never calls funding or switches to paid writes. `requireFree` rejects any nonzero price-cap configuration before reading a key or invoking the SDK. The operator enables `GIT_STORAGE_MODE=free`; this lazily initializes a 512 MiB byte allowance without overriding an existing revoked/restricted meter policy. Users do not provide a wallet or uploader config.

The native SDK returns Base58 transaction IDs (normally 43 or 44 characters); receipt signatures must be requested explicitly. Native readback follows at most three redirects and only preserves the same transaction path on the configured origin or the official Devnet sandbox CDN. Arbitrary origins, credentials, other networks and changed transaction paths are rejected. Content length/digest and receipt signatures remain mandatory.
