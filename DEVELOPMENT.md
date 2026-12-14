# Local development and verification

All four product domains are part of Free. These instructions do not authorize live uploads, funding, Mainnet, production deployments or billing.

## Checks

Use Bun 1.4.2, Node 24 and a Rust toolchain compatible with the committed lockfile.

```sh
bun install --frozen-lockfile
bun run lint
bun run format:check
bun run typecheck
bun run test
cargo test --workspace --locked
bun run build
bun run build:landing
bun run --cwd packages/cli build
bun run test:cli:e2e
bunx playwright install chromium
bun run test:docs
bun run test:e2e
```

The root test launcher creates an isolated home under `/tmp/opencode` before Bun imports modules. Do not run key or CLI filesystem tests against an operator home. The incremental formatter/linter currently covers the new control-plane, provider, build, CLI-control and key modules; it does not claim the unchanged legacy code has been reformatted or comprehensively linted.

The CLI lifecycle test applies migrations to a new temporary local D1 database and exercises signed commands across all four domains. Browser tests use fixture identities and local services. Provider outcomes in fixtures are explicitly test data; passing these checks does not establish live Irys or Akash operation.

Worker tests apply tracked migrations to isolated runtime databases. Local development must use `packages/worker/wrangler.local.jsonc`, whose KV/D1/DO bindings are local fixtures. The production configuration is separate and has no new D1 provisioned by this work.

## Signed CLI commands

Set `PERMAHUB_API_URL` to the local Worker origin and explicitly select `--environment local` for local commands. Configure the passphrase through an interactive shell prompt or a secret manager; do not place its value in command arguments or shell history. New identities require `PERMAHUB_KEY_PASSPHRASE` and are encrypted on disk.

```sh
permahub init
permahub account claim --environment local --input claim.json
permahub workspace list --environment local
permahub project create --environment local --input project.json
permahub bucket create --environment local --input resource.json
permahub site create --environment local --input resource.json
permahub fullstack create --environment local --input resource.json
permahub appforge create --environment local --input resource.json
permahub usage list --environment local
permahub activity list --environment local
permahub operation list --environment local
```

`claim.json` contains `idempotency_key`, `expected_version:0`, `legacy_owner` matching the signing key and `workspace_name`. Project input contains `idempotency_key`, the workspace's current `expected_version`, `workspace_id`, `slug`, and `kind` (`bucket`, `sites`, `fullstack`, or `appforge`). Each resource input contains `idempotency_key`, its project's current `expected_version`, `project_id` and `name`. Query inputs can contain bounded pagination/filter fields.

Use a unique idempotency key for a new intent. After an ambiguous response, retain the original input file/key and inspect operation history. Do not mint a new key simply to force another upload or deployment. Resource IDs and versions come from actual query/command responses.

A bucket is a Git repository, not a repository container. Creating a bucket initializes its private Git transport in the same transaction. Copy `clone_url` from `bucket list` or `bucket remotes`: personal URLs use `owner/bucket`, workspace URLs use `workspace/project/bucket`. Git settings input contains `expected_version`, `idempotency_key`, `visibility`, and `default_branch`; it has no child name.

Migration `0024_bucket_is_repository.sql` renames the old child table to one-to-one `bucket_git` metadata, initializes empty buckets, and splits old multi-repository buckets while preserving transport identities, ACLs and tombstones. Apply it as a coordinated Worker/web/CLI/helper release: the old nested creation/query endpoints are removed. Back up the control database before a remote rollout; local test migrations do not change deployed data. Existing canonical `ed25519:` remotes remain supported.

Product operations, payloads and version ownership are specified in [the product API contract](packages/worker/src/modules/products/API.md). Examples:

```sh
permahub bucket configure <bucket-id> --environment local --input repository.json
permahub generation verify <generation-id> --environment local --input command.json
permahub site releases --environment local --input filter.json
permahub site rollback <site-id> --environment local --input rollback.json
permahub fullstack release-create <service-id> --environment local --input release.json
permahub fullstack preview <service-id> --environment local --input preview.json
permahub workload stop <workload-id> --environment local --input stop.json
permahub appforge draft-save <app-id> --environment local --input draft.json
permahub appforge release-create <app-id> --environment local --input publish.json
permahub appforge deploy-preview <release-id> --environment local --input preview.json
permahub source create --environment local --input source.json
permahub build-config create --environment local --input config.json
permahub build create --environment local --input build.json
permahub build logs <build-id> --environment local --input cursor.json
permahub build cancel <build-id> --environment local --input command.json
```

All metadata queries require current server authorization. A loaded key, public owner URL or frontend selection does not grant workspace ownership. Managed private Git repositories require signed bucket reads; the legacy anonymous routes reject restricted content. Site channel activation is distinct from hostname routing.

The [source/build API contract](packages/worker/src/modules/builds/API.md) distinguishes unverified source registration, immutable build configuration, admitted dispatch and verified OCI readiness. Metadata registration never runs or certifies source code. No live builder, publisher or registry is configured here.

## Account login and authenticated Git

Configure WorkOS/AuthKit and the Worker origins as described in [the account authentication API](packages/worker/src/modules/account-auth/API.md), and apply all tracked D1 migrations before using account login. Hosted provider login requires real WorkOS credentials and provider configuration; local tests use a mock WorkOS endpoint.

```sh
export PERMAHUB_API_URL=http://127.0.0.1:8787
export PERMAHUB_ENVIRONMENT=local
permahub login --environment local
permahub account identity --environment local
```

Login reuses the selected local key (`PERMAHUB_KEY_FILE`, default `key.json`) and never overwrites an identity or conflicting account binding. Compare the confirmation code and public key in the browser before approving the device. Bindings are specific to API origin, environment and public key; signed commands automatically use their saved account/key IDs. `PERMAHUB_KEY_PASSPHRASE` unlocks an existing encrypted key or enables encryption for a new login key. Without a passphrase, new login keys use a private `0700` directory and `0600` file.

The Rust helper uses `permahub git-auth` to discover accessible managed repositories, read private refs/objects and submit managed Git writes through signed admission, upload permits, registration and commit. Discovery matches both the canonical owner in the remote URL and the repository name. A collaborator signs as their own saved account while retaining the repository owner's URL. Viewers can clone but cannot push. Authentication or permission failures propagate to Git. Public repositories remain clonable without a key or account binding. Private visibility here controls Permahub API access; permanently uploaded storage objects are not encrypted by this transport.

Set `PERMAHUB_ENVIRONMENT` for Git when one API has bindings in multiple environments. For local verification, build and select the current helper and CLI from the repository root:

```sh
cargo build --locked --bin git-remote-permahub
bun run --cwd packages/cli build
export PATH="$PWD/target/debug:$PATH"
export PERMAHUB_CLI_BIN="$PWD/packages/cli/dist/permahub"
git clone permahub://ed25519:<canonical-owner-public-key>/<repository>
```

`cargo test --workspace --locked` covers anonymous clone, signed private clone with content larger than the normal JSON transport limit, viewer rejection and collaborator push. These tests use a local API fixture and a storage receipt fixture; they do not perform live Irys writes or WorkOS login.

## Key compatibility

Existing v1 keyfiles remain readable without being rewritten. `permahub key encrypt [source.json] [encrypted-copy.json]` creates an encrypted copy, preserving its source and refusing any overwrite. Select that copy using `PERMAHUB_KEY_FILE`. The Rust Git helper delegates local signing to `permahub git-sign`, so it never receives the API seed. `PERMAHUB_CLI_BIN` may select the installed CLI executable; it is invoked with fixed arguments, without a shell.

Run identity and key lifecycle checks only with isolated temporary homes, as enforced by the test runner above. A newly generated key is a different identity and cannot restore authority associated with an older key.

## External integration gates

Read [provider implementation and verification evidence](packages/providers/README.md) before configuring a native writer. Irys Devnet connectivity, trusted receipt keys, readback, signer provisioning and approved spending policy are external gates. Unknown journaled writes are never blindly resubmitted. Legacy Turbo/Arweave bytes remain readable, but there is no new Turbo write fallback.

The existing `permahub deploy` new-write path currently fails before uploading because native verified Site activation is still being integrated. Existing signed rollback, binding operations and historical reads remain compatible. Do not describe this temporary block as a completed static publication workflow.

Akash Sandbox requires an approved isolated chain/provider, independent signer capability and finite approved policy. A pinned OCI image must exist in a real registry and pass provenance/pull verification. Source builds require a separately configured isolated builder and trusted publisher; no user code runs in the Worker or adapter. Missing infrastructure produces explicit errors rather than successful-looking records. These gates apply to all four Free domains without moving any domain to a paid tier.

### Updating workflow pins and the dependency inventory

Review the upstream maintainer, release notes and diff from the current commit. Resolve a release with `git ls-remote https://github.com/OWNER/REPO.git refs/tags/vX 'refs/tags/vX^{}'`. Use the peeled commit for an annotated tag. For dtolnay/rust-toolchain use `refs/heads/stable`. Check the selected commit against the upstream release or branch before editing the workflow. Record the full SHA and keep the version comment. Preserve read-only contents and disabled checkout credential persistence. Run `bun run check:actions` and the affected CI jobs before merging.

After a reviewed dependency change, regenerate the inventory with `bun run sbom`, inspect changes to versions, direct dependencies and lockfile hashes, then run `bun run sbom --check` and the regression suite. The inventory covers the root Bun and Cargo lockfiles, including optional platforms. It does not establish what runs in production.

## Free beta Git publication

Free Git uploads use the CLI's built-in zero-spend Devnet profile and dedicated encrypted local upload signer. Users do not configure a wallet, funding, or `PERMAHUB_IRYS_CONFIG`. Keep the existing API/environment selection and unlock the CLI key normally. Native writes on beta use `ENABLE_V2_IRYS_WRITE=true`, `GIT_STORAGE_MODE=free`, and `IRYS_DEVNET_GATEWAY=https://devnet.irys.xyz`; the server initializes the Free byte allowance on first admitted push without overriding existing restricted policy.

Payloads stay at most 95,000 bytes and Git chunks at 90,000 bytes. The entire signed storage envelope must remain at most 100,000 bytes. Free mode rejects a nonzero upload price cap. Lost upload acknowledgements trigger read-only receipt lookup, not another upload; transient official gateway GETs have bounded retries. No funding, replacement transaction, network fallback or paid retry occurs.

The explicit remote integration test is `bun scripts/beta-free-push-clone.ts --allow-beta-write`. It creates isolated synthetic beta resources; see [live evidence](audit/engineering/free-plan-beta-2026-12-13.md).
