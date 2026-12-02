# 00 — Baseline Audit: What Permahub Actually Is

**Audit date:** 2026-12-02
**Repository:** `permahub-click/permahub`, branch `product-discovery`, HEAD `deef923` ("Fixed"), 7 commits total
**Auditor note:** This audit was produced by reading every source file in the repository, installing the lockfile with Bun 1.4.5, running the project's own typecheck and test commands, and reading the live site at `https://permahub.click/`. Claims below are labelled **FACT** (observed directly), **OBSERVATION** (pattern across files), **INFERENCE**, **ASSUMPTION**, or **UNKNOWN**.

---

## 1. Executive finding

**FACT — The product that exists in this repository is not the product described in the mission brief.**

The brief describes a mature "Software Distribution & Continuity Infrastructure" with Irys static delivery, Aleph full-stack compute, buckets, preservation records, AEAD client-side encryption, attestors, `VERIFIED/ACCEPTED/PUBLISHED` release states, and a `v1.0.0-rc3` architecture review. None of that exists at `deef923`. There is no `docs/` directory, no ADRs, no specification files, no encryption code, no preservation record, no attestor, no Irys or Aleph integration, and no `v1.0.0-rc3` tag or artifact in this repository.

The repository is a **~3,100-line v1 monorepo** (excluding lockfiles) that implements three narrow public-good capabilities on Cloudflare and Arweave:

1. **Permanent public Git remotes** (`git push permahub main`) through a Rust Git remote helper that stores Git objects as Arweave data items.
2. **Static site deployment** from a local build directory into an Arweave path manifest, served by a Cloudflare Worker.
3. **FlashNS** — readable custom names (e.g. `myapp.bernie`) mapped to those manifests, with TTL expiry and a locally-run DNS resolver that rewrites confirmed names to loopback.

**INFERENCE — The brief's architecture belongs to a different (uncommitted or separate) design track.** It cannot be audited here. This document therefore audits what is real, and flags the brief's `rc3` risk list as **UNKNOWN / not applicable to this tree** while checking whether analogous defects exist in the actual implementation (Section 7).

---

## 2. Inventory: what is in the repository

| Area | Path | Lines | Status |
|---|---|---:|---|
| Landing site | `apps/landing/` (Astro, 2 pages, CSS, client script) | ~450 | IMPLEMENTED, typechecks |
| Workspace dashboard | `apps/web/` (Astro, 1 page, client script) | ~330 | IMPLEMENTED, typechecks; client-side only |
| Shared contracts/crypto | `packages/shared/src/index.ts` + tests | 163 + 136 | IMPLEMENTED, 16 tests pass |
| CLI | `packages/cli/` (`init`, `deploy`, `flashns link`, `resolver`) | ~350 + 216 tests | IMPLEMENTED, 10/12 tests pass here |
| Git remote helper | `packages/git-helper/` (Rust, 803 + 166 test lines) | ~970 | IMPLEMENTED, NOT RUN (no Rust toolchain in audit env) |
| Worker/API | `packages/worker/` (Hono, 2 Durable Object classes, DNS) | ~565 + 354 tests | IMPLEMENTED; integration tests CANNOT RUN here |
| Installer | `scripts/install-local.sh` | ~40 | IMPLEMENTED |
| Documentation | root `README.md` only | 17 | PARTIAL |
| CI/CD, ADRs, specs, schemas | — | 0 | ABSENT |

`FACT` — Workspaces declared in `package.json`: `packages/shared`, `packages/cli`, `packages/worker`, `apps/web`, `apps/landing`. Rust workspace: `packages/git-helper`.

`FACT` — No `.github/` directory, no CI workflow, no Dockerfile, no OpenAPI document, no JSON Schema, no migration framework, no observability configuration.

---

## 3. What actually works (verified)

### 3.1 Cryptographic identity and request authorization
`FACT` — `packages/shared/src/index.ts` implements:
- Edwards-curve Ed25519 keys via WebCrypto; key files are `{version:1, algorithm:"ed25519", private_key, public_key}` hex seeds.
- A deterministic JSON canonicalization function (JCS-style: sorted keys, UTF-16 code-unit ordering, rejection of non-finite numbers, unpaired surrogates, and non-plain objects).
- Signed envelopes: `permahub-v1\n{action}\n{owner}\n{target}\n{timestamp}\n{nonce}\n{payload_sha256}\n`, ±300 s freshness window (`now-300 … now+30`), UUIDv4 nonce, hex-128 signature.
- Payload hash verification before signature verification.

`FACT` — The Worker's `ObjectCoordinator` persists used nonces in Durable Object SQLite with a 301-second expiry and rejects replays with HTTP 409. Ref updates use optimistic concurrency (`old` SHA must match current) plus ancestry verification for non-forced updates.

`OBSERVATION` — This is the strongest engineering in the repository: the signed-envelope, replay-protection and Git-ref CAS design is coherent and tested.

### 3.2 Content storage and integrity
`FACT` — Uploads are ANS-104 "type 2" data items signed with Ed25519 and POSTed to `https://upload.ardrive.io/v1/tx/solana` with **no payment headers**. The receipt `id` is compared with the locally computed data-item ID. Content ≤ 95,000 bytes is uploaded directly; larger content is split into 90,000-byte chunks with a canonical JSON manifest containing per-chunk SHA-256 and a whole-content SHA-256. Reconstruction verifies size, order, per-chunk hashes and the final hash.

`FACT` — Git objects are stored by Git SHA-1, and retrieval recomputes `"{type} {len}\0" + data` SHA-1 before serving. Ref updates require the referenced object to be registered and branches to point at commits.

### 3.3 Static hosting and naming
`FACT` — The Worker serves assets from a path manifest or from a repository tree walk, with an immutable cache keyed by transaction ID, ETag support, MIME allowlist, and `X-Content-Type-Options: nosniff`. HTML served through the gateway route gets a `<base href>` rewrite and `Content-Security-Policy: sandbox allow-scripts; worker-src 'none'`.

`FACT` — `FlashNS` domain records support `ephemeral` (TTL up to 31,536,000 s) and `permanent` modes; expired records return HTTP 410 and DNS NXDOMAIN. Custom namespaces are restricted to `.permahub.click`, `.bernie`, `.hackon`, `.web3`, `.permahub`, with a live DNSSEC-validated root-NXDOMAIN check for the foreign suffixes.

`FACT` — A local resolver (`permahub resolver`) provides UDP/TCP DNS and an HTTP proxy on loopback, forwarding DoH to the Permahub API and rewriting A/AAAA only when the upstream answer is authoritative and carries a `permahub-manifest=` TXT record.

### 3.4 Test and typecheck results (this environment)

| Check | Command | Result |
|---|---|---|
| Typecheck, all 5 workspaces | `bun run typecheck` | **PASS**, 0 errors / 0 warnings |
| Shared + CLI tests | `bun test packages/shared packages/cli` | **FAIL**: 24 pass, **2 fail** |
| Worker integration tests | `bun run --cwd packages/worker test` | **COULD NOT RUN**: `wrangler dev` remote proxy requires login |
| Rust helper tests | `cargo test` | **NOT RUN**: no Rust toolchain installed |
| Build (web) | `bun run build` | Not run (not needed for a docs-only change) |

The two CLI failures are the tests that mutate `process.env.HOME` and expect `os.homedir()` to follow it (`deploy uploads…`, `FlashNS signs…`). In this Bun 1.4.5 container `os.homedir()` resolves to `/workspace/homes/…` irrespective of the mutation, so the CLI reads a non-existent key file. **INFERENCE:** this is a test-isolation defect (environment-dependent global state), not necessarily a product defect on a developer machine. It is nonetheless a reproducibility failure that must be fixed before CI can be trusted.

---

## 4. What is partially implemented

| Capability | What exists | What is missing |
|---|---|---|
| Dashboard | Read-only explorer for repos, refs, deployments, FlashNS; local key import and client-side signing | No account, no write flows beyond signing envelopes, no verification status, no key management UI |
| Deployments | Append-only deployment rows with `active` pointer per `(owner, project, branch)`; rollback by `rollback_id` to a previous manifest | No build metadata, no environment manifest, no release states, no approval, no diff |
| Repository hosting | Bare refs, object registration, tree asset serving | No pack protocol, no clone over HTTP, no large-repo support, no GC, no private repos |
| FlashNS | Domain registry, TTL, aliases, DNS DoH endpoint, local resolver | No public-domain ownership proof (explicitly refused), no registrar integration, no browser-resolvable path for custom TLDs without local resolver |
| Verification | SHA-1 object integrity and SHA-256 chunk integrity at read time | No verification record, no receipt, no periodic re-verification, no attestation, no proof of retrievability |
| CLI | `init`, `deploy`, `flashns link`, `resolver` | No `verify`, no `restore`, no `status`, no `gc`, no machine-readable output mode, no `--json` errors |

---

## 5. What is documented but not implemented

**FACT** — The root `README.md` points to a **separate** documentation repository (`permahub-click/documentation`) for quickstart, identity, git, deployments, FlashNS, dashboard and CLI reference. Those documents are not in this tree and were not audited.

**FACT** — The live landing page claims:
- "Permanent Git & static hosting with instant custom TLDs."
- "Zero-fee, permanent storage… Keep each file under 100 KB; Permahub enforces a precise 95,000-byte limit per asset."
- "Site assets are signed and stored through ArDrive Turbo."
- "Ephemeral links expire on schedule; the edge stops serving them when their TTL ends."
- A comparison table claiming: identity by key vs provider account; permanent Git history vs "while your plan is active"; permanent assets "no monthly meter"; instant FlashNS vs DNS propagation.

**OBSERVATION** — Those claims are consistent with the code **except** the economics: the free upload allowance is not unlimited (Section 7.1). "No monthly meter" is true for the customer only because Permahub itself currently absorbs no storage bill — it relies on a free tier with hard lifetime caps.

---

## 6. Architecture as built

```mermaid
flowchart LR
  Dev[Developer laptop] -->|git push permahub| GH[git-remote-permahub<br/>Rust]
  Dev -->|permahub deploy| CLI[Bun CLI]
  CLI -->|ANS-104 data items, no payment| Turbo[ArDrive Turbo<br/>upload.ardrive.io]
  GH -->|signed envelopes + objects| API[Cloudflare Worker<br/>api.permahub.click]
  CLI -->|signed envelopes| API
  API --> CAT[(ObjectCoordinator DO<br/>catalog: objects, refs meta,<br/>deployments, domains, nonces)]
  API --> REPO[(RepoCoordinator DO<br/>per owner/repo refs)]
  API --> KV[(Workers KV<br/>refs/domain/repo caches)]
  API -->|read by tx id| GW[turbo-gateway.com / arweave.net]
  Visitor -->|Host: *.permahub.click| API
  Visitor -->|FlashNS custom TLD| RES[Local resolver<br/>127.0.0.1:5353]
  RES --> API
```

**FACT — Storage topology is single-provider.** All content goes to Arweave via ArDrive Turbo. There is no provider abstraction, no secondary replica, and no fallback if Turbo or the gateway is unavailable.

**FACT — Metadata topology is a single global Durable Object** (`catalog-v1`) holding objects, commit parents, repos, deployments, active pointers, domains, aliases and nonces in one SQLite-backed DO. Every repo has a second DO for refs. KV is used as a read cache with a hand-rolled 1-write-per-second throttle (`DurableKV`) to respect KV limits.

**INFERENCE — The catalog DO is a scalability and blast-radius bottleneck.** All tenants share one SQLite database and one DO's single-threaded execution. Cloudflare DO SQLite has per-object storage limits and single-region placement; every object lookup, domain resolution and nonce check passes through it.

---

## 7. Risks and defects found in the actual code

These replace the brief's `rc3` list, which cannot be evaluated against this tree. Each item cites the observed code.

### 7.1 Business-critical: the free-tier ceiling
**FACT** — `upload.ts` sends data items with no payment header and retries 429s, never adding payment. The CLI test is literally named "zero-payment uploads enforce boundary… and never add payment headers".
**FACT** — ArDrive/ar.io documentation states the Turbo free tier is **105 KiB per file**, **10 MiB over the lifetime of a wallet**, and **10 MiB over the lifetime of an IP range**; larger uploads are billed (HTTP 402 when allowance is exhausted). Turbo list pricing for larger files is quoted around **$44–55 per GiB** one-off.
**INFERENCE** — A user can publish at most ~10 MiB of total content, ever, per wallet (and per network), before uploads fail. A single modern JS site's `node_modules`-free `dist/` often exceeds this. The "permanent, zero-fee hosting" promise therefore has a hard, undocumented-in-product ceiling and an unowned cost liability if Permahub ever pays for uploads.

### 7.2 Public-before-validation (analogue of the brief's plaintext leak)
**FACT** — `permahub deploy` uploads every asset to public Arweave storage **first**, then signs and registers the deployment (`index.ts` lines ~62–78). If the API call fails (expired envelope, name conflict, invalid manifest), the content is already public and permanent, with no registry record and no way to remove it.
**INFERENCE** — This is the same class of defect the brief attributes to "immutable public uploads before metadata revision validation", and it is real here.

### 7.3 No confidentiality, no deletion, no erasure path
**FACT** — There is no encryption in the repository. `README.md` and the docs page instruct users to treat everything as public and permanent, and warn that expiring a name or rolling back a release does not erase uploaded content.
**INFERENCE** — The product cannot serve any workload containing personal data, secrets, or regulated content, and cannot honour GDPR/CCPA erasure requests for content it stores. This is a structural market limitation, not a bug.

### 7.4 Receipts do not bind Permahub metadata
**FACT** — The only upload receipt check is `receipt.id !== item.id`. Deployment records store a manifest transaction ID. No signature binds "this deployment, for this owner/project/branch, at this time" to the stored manifest.
**INFERENCE** — A party who controls the metadata store could repoint a domain or deployment to different content without producing a verifiable, signed claim; conversely, a user cannot prove to a third party what was published when.

### 7.5 Snapshot/revision consistency
**FACT** — `GET /api/v1/bucket/:owner/:repo/refs` returns a **KV-cached** snapshot, falling back to the DO and writing the cache asynchronously. `repoAsset()` reads that snapshot and then walks Git objects through the catalog. Domain records are cached separately in KV (`flashns:{fqdn}`) with TTL-derived expiry.
**INFERENCE** — A read can observe refs from time T1 and objects/domains from T2; KV eventual consistency can serve stale refs after a push. There is no revision number, no ETag on refs, and no read-your-writes guarantee for the API consumer.

### 7.6 Recovery semantics are absent
**FACT** — "Deployment" = a manifest pointer. There is no record of the build command, toolchain versions, dependencies, environment variable names, or infrastructure configuration that produced it. Rollback moves a pointer; it does not restore the ability to rebuild.
**INFERENCE** — This is exactly the gap the brief calls "recovering an artifact is not equivalent to recovering operational capability". The repository currently implements artifact durability only.

### 7.7 Validation is hand-written, not schema-backed
**FACT** — Validation is imperative (`requireValue`, regexes, ad-hoc loops). There are no JSON Schemas, no generated types, no OpenAPI contract, and no shared validation between Rust, TypeScript and the Worker. Rust re-implements the same rules by hand (`main.rs` key/tx/URL checks).
**INFERENCE** — Contract drift between the three implementations is likely and untested; the only cross-language test is `packages/git-helper/tests/protocol.rs`, which was not executed here.

### 7.8 Operational and abuse gaps
**FACT** — CORS is `origin: '*'` on all routes; body limit is 1 MB; there is no rate limiting, quota, per-owner storage accounting, abuse reporting, or takedown workflow. `X-Permahub-Host` is trusted whenever the request host is `api.permahub.click`.
**INFERENCE** — Because anyone can register an ed25519 identity for free and upload via Turbo directly, Permahub's abuse surface is mostly upstream (Turbo), but its own API can be used to enumerate owners/repos and to serve attacker-controlled HTML from `api.permahub.click` (sandboxed only on the gateway path). This needs a threat model before any hosted offering.

### 7.9 Test and CI reproducibility
**FACT** — CLI tests depend on `HOME` mutation that Bun does not honour here (2 failures). The Worker test config resolves the KV binding with `"remote": true`, so `vitest-pool-workers` starts a remote proxy and fails without `wrangler login`. There is no CI workflow to catch either.
**INFERENCE** — The project currently has no trustworthy, offline-reproducible verification path. This is a Gate-7 (implementation readiness) blocker independent of product strategy.

---

## 8. Capabilities worth preserving

| Capability | Why it matters for any future direction |
|---|---|
| Canonical JSON + Ed25519 envelope + nonce replay defence | Reusable signed-command protocol for CLI, agents and CI; already tested |
| Content-addressed chunking with SHA-256 manifests | Provider-neutral bundle format; works for snapshots, not just sites |
| Git object verification by SHA-1 | Enables "verify what you restored" rather than "trust the store" |
| Ref CAS + ancestry checks | Correct Git remote semantics; needed for safe automated ref updates |
| ANS-104 data-item construction | Portable, self-authenticating envelopes; can target other bundlers |
| Immutable cache + integrity-checked serving | Good pattern for artifact distribution |
| Strict DNS/namespace validation | Useful if naming survives in any form |

## 9. Components that should not be carried forward without new evidence

| Component | Assessment |
|---|---|
| FlashNS custom TLDs (`.bernie`, `.hackon`, `.web3`) | **RECOMMENDATION: stop investing.** Requires a local resolver to work for most users; no registrar path; competes with free wildcard DNS + HTTPS that every host already provides. Novelty, not pain relief. |
| Local DNS resolver / HTTP proxy | High complexity, high support burden, tiny audience. Keep as a demo only. |
| "Permanent public by default" hosting | Structurally excludes private/commercial workloads and conflicts with erasure obligations. |
| Single global catalog DO | Fine for a prototype; a scaling and blast-radius liability for a paid product. |
| `'irys/paths'` manifest label while uploading to ArDrive Turbo | **FACT:** the string is vestigial; `PathManifest.manifest === 'irys/paths'`. Misleading to integrators and evidence of unfinished provider abstraction. |
| Anonymous key-only identity as the only account model | No recovery, no team, no billing, no revocation. Cannot support a paid B2B product. |

---

## 10. Capability ledger

| Capability | IMPLEMENTED | TESTED | DOCUMENTED | PROPOSED |
|---|---|---|---|---|
| Ed25519 identity + signed envelopes | Yes | Yes (shared 16 tests) | Partial (external docs repo) | — |
| Replay protection / nonce store | Yes | Indirect | No | — |
| Git push to permanent remote | Yes (Rust helper) | **Unverified here** (no cargo) | External | — |
| Git clone/fetch from permanent remote | Yes (helper) | **Unverified here** | External | — |
| Static deploy from directory | Yes | Partial (2 tests fail here) | External | — |
| Chunked large-object upload | Yes | Yes | No | — |
| Deployment rollback | Yes | No | External | — |
| FlashNS naming + TTL | Yes | Yes (CLI/DNS) | External | — |
| DNS resolver (UDP/TCP/HTTP) | Yes | Yes | External | — |
| Private repositories / encryption | **No** | — | No | Brief only |
| Accounts, teams, RBAC, billing | **No** | — | No | — |
| Preservation record / verification receipt | **No** | — | No | Brief only |
| Provider abstraction (Irys/Aleph/multi-store) | **No** | — | No | Brief only |
| Restore / rebuild capability | **No** | — | No | — |
| JSON Schema / OpenAPI / ADRs | **No** | — | No | — |
| CI, observability, quotas, abuse controls | **No** | — | No | — |

---

## 11. Baseline conclusion

**OBSERVATION** — Permahub today is a technically interesting, narrowly useful **permanent public publishing demo**: it makes a Git push and a static build survive the death of a hosting account, at the cost of a 95 KB per-file ceiling, a ~10 MiB lifetime upload allowance, permanent public disclosure, and no recovery of build capability.

**INFERENCE** — The brief's richer architecture does not exist here, so the strategic question cannot be "should we keep the current direction?" It is: *does the verified behaviour in this repository address a problem anyone pays for, and if not, what should be built on top of the reusable primitives?*

**RECOMMENDATION** — Treat the repository as a **technology asset, not a product strategy**. Preserve the signed-command protocol, content-addressed chunk format and integrity verification. Do not expand permanent public hosting, custom TLDs, or decentralized-compute integrations until a paying customer segment and a validated job are established. Proceed to Phases II–V to test whether "software continuity" is that job.

---

## Evidence register (this document)

| Claim | Source | Accessed |
|---|---|---|
| Turbo free tier: 105 KiB/file, 10 MiB lifetime per wallet and per IP range | https://docs.ar.io/sdks/ario-deploy/free-tier | 2026-12-02 |
| Turbo pricing ~$44–55/GiB for larger files | https://turbo.ar.io/ | 2026-12-02 |
| GitHub Actions artifacts default 90-day retention | https://docs.github.com/en/organizations/managing-organization-settings/configuring-the-retention-period-for-github-actions-artifacts-and-logs-in-your-organization | 2026-12-02 |
| Live product claims and 95,000-byte limit | https://permahub.click/ | 2026-12-02 |
