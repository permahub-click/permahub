# Architecture Diagrams

All diagrams are Mermaid and render in GitHub/GitLab. They are normative for component boundaries, not for implementation detail.

---

## 1. C4 Level 1 — System context

```mermaid
flowchart TB
  subgraph People
    F[Founder / CTO]
    M[Agency director]
    E[Engineer / agent operator]
    AU[Auditor / client]
  end
  subgraph Permahub
    CLI[CLI + verifier<br/>local-first]
    API[Control plane]
    WEB[Web console]
    MCP[MCP server]
  end
  subgraph External
    GIT[Git host]
    CICD[CI provider]
    STORE[Customer object storage]
    IDP[Identity provider]
    BILL[Billing provider]
    ALERT[Email / Slack]
  end
  F --> CLI
  M --> WEB
  E --> CLI
  E --> MCP
  AU --> WEB
  CLI --> API
  MCP --> API
  WEB --> API
  CLI --> GIT
  CLI --> STORE
  CLI --> CICD
  API --> IDP
  API --> BILL
  API --> ALERT
  API --> STORE
```

---

## 2. C4 Level 2 — Containers

```mermaid
flowchart LR
  subgraph Client
    CLI[CLI<br/>Bun/TS]
    VER[Verifier lib<br/>TS + Rust parity]
    MCP[MCP server]
    WEB[Web console]
  end
  subgraph Platform
    API[API<br/>Hono]
    SCHED[Scheduler<br/>cron + advisory lock]
    SIGN[Signing / KMS]
    WORK[Webhook worker]
  end
  subgraph Data
    PG[(Postgres 16)]
    OBJ[(Object storage)]
    AUD[(Audit partitions)]
  end
  CLI --> API
  CLI --> OBJ
  CLI --> VER
  MCP --> API
  WEB --> API
  API --> PG
  API --> SIGN
  API --> OBJ
  SCHED --> PG
  SCHED --> API
  WORK --> ALERT[Email/Slack]
  API --> WORK
  API --> AUD
```

---

## 3. Component diagram — verification

```mermaid
flowchart TB
  subgraph Verification
    RES[SnapshotResolver] --> INT[IntegrityVerifier]
    INT --> REST[RestoreExecutor]
    REST --> DEP[DependencyInstaller]
    DEP --> BUILD[BuildRunner]
    BUILD --> SMOKE[SmokeRunner]
    SMOKE --> JUDGE[ResultJudge]
    JUDGE --> REC[ReceiptIssuer]
  end
  RES -->|bundle.json| OBJ[(Object storage)]
  INT -->|objects| OBJ
  REST -->|clean workspace| TMP[(Temp dir/container)]
  REC -->|signature| KEY[Workspace key]
  REC -->|receipt| API[Control plane]
```

**Determinism boundary:** `IntegrityVerifier`, `ResultJudge` and `ReceiptIssuer` are pure/deterministic. `DependencyInstaller` and `BuildRunner` interact with the network and are the main source of flakiness; they must be fingerprinted and their network access recorded.

---

## 4. Deployment diagram

```mermaid
flowchart TB
  subgraph User environment
    LAPTOP[Laptop<br/>CLI + Docker]
    CIRUN[CI runner<br/>ephemeral]
  end
  subgraph Cloud region US
    EDGE[CDN / WAF]
    APIS[API instances]
    PGM[(Postgres primary)]
    PGR[(Read replica)]
    OBJM[(Managed object storage)]
    CRON[Cron scheduler]
  end
  subgraph Cloud region EU
    OBJE[(Managed object storage EU)]
  end
  LAPTOP --> EDGE
  CIRUN --> EDGE
  EDGE --> APIS
  APIS --> PGM
  APIS --> PGR
  APIS --> OBJM
  APIS --> OBJE
  CRON --> APIS
  LAPTOP -->|BYO| CUST[(Customer bucket)]
  CIRUN -->|BYO| CUST
```

---

## 5. Data flow — snapshot (trust boundaries marked)

```mermaid
flowchart LR
  SRC[Working tree<br/>TRUSTED] -->|scan| SEC[Secret scanner]
  SEC -->|block| X[Abort]
  SEC -->|clean| BUN[Bundler]
  BUN -->|objects| HASH[SHA-256]
  HASH -->|PUT| STORE[(Storage<br/>UNTRUSTED)]
  STORE -->|read-back| VERIFY{Digest match?}
  VERIFY -->|no| FAIL[Fail closed]
  VERIFY -->|yes| META[Meta only<br/>digest,size,count]
  META -->|POST| API[Control plane<br/>TRUSTED-FOR-METADATA]
```

**Boundary rule:** content never crosses into the control plane. If a future feature needs content (e.g. hosted diagnostics), it must be explicit, opt-in, and separately consented.

---

## 6. Sequence — incident recovery

```mermaid
sequenceDiagram
  participant U as Engineer
  participant CLI
  participant S as Storage
  participant API as Control plane
  U->>CLI: permahub restore <snapshot> --to ./recovered
  CLI->>API: GET snapshot metadata + receipt
  API-->>CLI: digest, storage ref
  CLI->>S: GET bundle.json
  CLI->>CLI: verify bundle digest
  CLI->>S: GET objects (parallel, bounded)
  CLI->>CLI: verify each SHA-256
  alt integrity failure
    CLI-->>U: E_INTEGRITY, nothing written
  else verified
    CLI->>CLI: extract to staging
    CLI->>CLI: verify commit SHA
    CLI->>CLI: atomic move to target
    CLI-->>U: restored + RESTORE.md (receipt link)
  end
```

---

## 7. Trust boundary diagram

```mermaid
flowchart TB
  subgraph TB1["Trusted: customer machine/CI"]
    K[Private keys]
    CODE[Source code]
    ENVV[Env values]
  end
  subgraph TB2["Semi-trusted: customer bucket"]
    B[Encrypted/plain bundles]
  end
  subgraph TB3["Trusted-for-metadata: Permahub"]
    META[Projects, digests, receipts]
    TOK[Token hashes]
  end
  subgraph TB4["Untrusted: third parties"]
    AUD[Auditor verifier]
    AGENT[Agent runtime]
  end
  K -->|signs| META
  CODE --> B
  ENVV -.never.-> B
  META -->|public receipt| AUD
  AGENT -->|scoped token| META
  AGENT -.no destructive ops.-> META
```

---

## 8. State/consistency model

```mermaid
flowchart LR
  W[Write path] --> PG[(Postgres strong)]
  W --> OBJ[(Object store strong per object)]
  R[Read path] --> CACHE[CDN cache<br/>receipts only]
  CACHE --> PG
  PG -->|async| EXPORT[Export/read models]
```

**Consistency rules:**
- Snapshot metadata is written only after storage read-back succeeds (no "eventually consistent" snapshot).
- Receipts are immutable; reads may be cached, writes are strongly consistent.
- Project status is derived from the latest receipt; a cached badge may lag by ≤60 s and must show the receipt timestamp.

---

## 9. What the diagrams deliberately do not show

- No message broker, service mesh, or sidecars.
- No hosted runner fleet.
- No blockchain/Arweave in the critical path (optional anchor only).
- No LLM component in the data path.
