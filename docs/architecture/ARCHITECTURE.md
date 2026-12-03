# System Architecture

**Design driver:** the product must prove recovery without owning the customer's code, compute or storage. That single constraint produces a small control plane, a local-first CLI, verification inside the customer's CI, and storage in the customer's bucket by default.

**Status:** sections marked (ADR-0010…0014) are aligned to those Proposed ADRs and remain provisional until they are ratified.

---

## 1. Principles

1. **Local-first recovery.** Snapshot, restore and export must work with the control plane offline.
2. **Deterministic core.** Hashes, canonicalization, exit codes and the `verified`/`partial`/`failed` derivation rule are deterministic; no model output can change them.
3. **Customer-owned data path.** Code and bundles live in the customer's storage by default; the control plane stores metadata and receipts only.
4. **Run where the code already runs.** Verification executes in CI; no container fleet in MVP.
5. **Explicit contracts.** JSON Schemas + test vectors; one canonicalizer per language.
6. **Boring infrastructure.** Postgres + object storage + a small API. No broker, no microservices, no Kubernetes in MVP.
7. **Fail visible.** Every failure has a category and a next action.
8. **Minimal blast radius.** Tenant isolation by construction; tokens scoped; destructive operations absent from agent surfaces.

---

## 2. System context

```mermaid
flowchart TB
  Dev[Developer] --> CLI[Permahub CLI]
  Agent[AI agent] --> MCP[MCP server / CLI JSON]
  CI[Customer CI] --> CLI
  CLI -->|metadata, receipts| API[Control plane API]
  CLI -->|bundles| Store[(Customer bucket / managed storage)]
  CLI -->|executes| Runner[Local container / CI runner]
  MCP --> API
  CI --> Runner
  API --> DB[(Postgres)]
  API --> IdP[Identity provider]
  API --> Billing[Billing provider]
  API --> Email[Email/Slack]
  Verifier[Third-party verifier] -->|public key + receipt| Receipt[Receipt JSON]
  Auditor[Auditor/client] --> Receipt
```

**Trust boundaries:** customer machine/CI (trusted to execute; holds the key for `trust_model: self`), customer bucket (untrusted storage, integrity verified), control plane (trusted for metadata, not for content; holds the notary KMS key), third-party verifier (untrusted, verifies signatures and reports the declared trust model rather than a verdict of "valid").

---

## 3. Containers

| Container | Technology | Responsibility | Scaling |
|---|---|---|---|
| CLI | TypeScript/Bun (existing runtime) | Detect, snapshot, restore, verify locally, export, auth | Stateless, local |
| Control plane API | Hono on Cloudflare Workers or Node | Projects, snapshots metadata, runs, receipts, tokens, entitlements | Horizontal |
| Database | Postgres 16 | Tenancy, metadata, receipts index, audit | Vertical first, read replica later |
| Object storage | S3-compatible (R2/S3) | Bundles, exports | Managed by provider |
| Scheduler | Cron (Workers cron / Postgres advisory lock) | Dispatch scheduled verifications to customer CI and derive `missed` absence; no queue | Single leader |
| Verifier library | TypeScript (+ Rust parity) | Offline receipt verification | Local |
| MCP server | TypeScript | Agent tool surface over API | Stateless |
| Web app | Minimal SSR/SPA | Status, receipts, settings | CDN |
| Email/Slack | Provider APIs | Alerts | — |

**What is deliberately absent:** message broker, Kubernetes, service mesh, container runner fleet, search cluster, data lake, blockchain node.

---

## 4. Component view (control plane)

```mermaid
flowchart LR
  subgraph API
    Auth[Auth middleware]
    Proj[Project service]
    Snap[Snapshot service]
    Run[Run service]
    Rec[Receipt service]
    Ent[Entitlement service]
    Aud[Audit service]
  end
  Proj --> DB[(Postgres)]
  Snap --> DB
  Snap --> Store[(Object storage)]
  Run --> DB
  Rec --> DB
  Rec --> Sign[Signing/KMS]
  Ent --> DB
  Aud --> DB
  Auth --> Ent
```

**Rules:** services share the database but not tables' ownership; each service has a repository module; cross-service calls go through interfaces, not SQL joins across contexts (except read models). This is a modular monolith, not microservices (ADR-0002).

---

## 5. Critical sequence: snapshot + verify

```mermaid
sequenceDiagram
  participant U as Developer/CI
  participant CLI
  participant S as Object storage
  participant A as API
  participant CI as Customer CI
  U->>CLI: permahub snapshot
  CLI->>CLI: detect + validate manifest
  CLI->>CLI: secret scan + capture (commit, working tree, LFS, submodules)
  CLI->>CLI: derive completeness, compute content_digest
  CLI->>S: PUT objects (idempotent)
  CLI->>S: PUT bundle.json
  CLI->>S: GET verify objects + digest
  CLI->>A: POST /snapshots (content_digest, completeness, size, storage ref)
  A-->>CLI: snapshot_id (deduped by content_digest)
  alt local executor
    U->>CLI: permahub verify <snapshot>
    CLI->>S: GET bundle + objects
    CLI->>CLI: restore, build, checks, derive outcome
    CLI->>CLI: canonicalize + sign receipt (declared trust_model)
    CLI->>A: POST /receipts (body_canonical, signature)
  else dispatched to CI
    U->>A: request verification (or schedule fires)
    A->>CI: workflow_dispatch; record ci_run_id
    CI->>S: GET bundle + objects
    CI->>CI: restore, build, checks, derive outcome, sign
    CI->>A: POST /receipts (body_canonical, signature)
    A-->>A: run becomes observed, or missed past the expected window
  end
```

**Key property:** the API never sees source code or env values; it sees content digests, sizes, completeness summaries and receipts. This is both a privacy feature and a simplification.

---

## 6. Deployment

### MVP
- Control plane: single region (US), Postgres managed, object storage per customer/region.
- CLI distributed via npm/bun and a signed standalone binary.
- GitHub Action published to Marketplace.
- Web on a CDN.
- Backups: Postgres PITR; receipt index export nightly.

### Growth
- Read replica for receipt reads; CDN cache for public receipts.
- Scheduler leader election; idempotent job execution.
- EU region for managed storage and control-plane metadata (data residency).
- Optional managed runner (only if customers demand it and unit economics support it).

### Self-hosted (enterprise, later)
- Same containers via Docker Compose/Helm; external Postgres and S3; no vendor lock-in in the data path.

---

## 7. Data flow and classification

| Data | Where it lives | Classification | Encryption |
|---|---|---|---|
| Source/bundle | Customer bucket (default) or managed | Customer confidential | SSE (customer) or AES-256-GCM (managed); optional age |
| Manifest | Postgres + bundle | Confidential (may reveal stack) | At rest (DB) |
| Env var names | Manifest | Confidential | At rest |
| Env var values | **Never stored** | — | — |
| Receipt (JSON + canonical bytes) | Postgres + customer copy | Internal/shareable | Signed; `body_canonical` is authoritative, `jsonb` is an index |
| Audit events | Postgres append-only | Confidential | At rest |
| Tokens | Hash only | Secret | SHA-256 hash |
| Telemetry | Analytics provider | Aggregated | Opt-in, pseudonymous |

---

## 8. Architecture trade-offs

| Decision | Alternative | Why chosen | Cost |
|---|---|---|---|
| Modular monolith | Microservices | 2-person team; transactional consistency; simple ops | Coupling risk managed by modules |
| Verification in CI | Hosted runner fleet | Zero capex; uses customer's environment (more credible) | Setup friction; CI variance |
| BYO bucket default | Managed storage only | Portability, trust, low COGS | Onboarding friction |
| Postgres | D1/DynamoDB | Relational integrity, RLS, easy reporting | Ops burden (managed) |
| Postgres RLS | App-only filtering | Defence in depth | Slight perf/complexity |
| Ed25519 receipts | JWT/JWS | Small, fast, standard, offline-verifiable | Key distribution UX |
| No broker | Queue table + cron | Simpler; low volume | Polling latency |
| Dispatch-and-observe | Worker queue + hosted runners | Permahub cannot enforce a timeout or a heartbeat it does not own, so it does not pretend to | Timeliness depends on CI callbacks; `missed` needs careful copy |
| Cloudflare Workers | Node servers | Cheap, global, low ops | Runtime limits; vendor coupling |

---

## 9. Architecture risks

1. **CI variance** makes identical outcomes hard; mitigate with pinned images, explicit environment fingerprints, and by reporting which levels ran rather than collapsing everything into pass/fail.
2. **Postgres single point of failure** for metadata; mitigate with PITR and a documented degraded mode (local restore still works).
3. **Customer bucket misconfiguration** causes support load; mitigate with a setup validator and a "storage doctor" command.
4. **Cloudflare lock-in** for the control plane; mitigate by keeping the API portable (Hono + Postgres) and documenting a Node deployment.
5. **Receipt key management** is the trust root; compromise invalidates trust. Mitigate with per-workspace keys, rotation, and a published key history plus revocation list (ADR-0010). A transparency log is the V2 addition, not the V1 requirement.

---

## 10. What would change this architecture

| Signal | Change |
|---|---|
| >30% of customers cannot run containers locally | Add a managed runner (cost model must support it) |
| Enterprise demand | Add SSO, self-hosted deployment, EU region |
| >10k workspaces | Shard metadata by workspace; extract read models |
| Receipt adoption by third parties | Publish key history and revocation (ADR-0010); add a transparency log if independent signing-time proof is demanded |
| Multi-service verification at scale | Introduce a job orchestrator (only then) |
