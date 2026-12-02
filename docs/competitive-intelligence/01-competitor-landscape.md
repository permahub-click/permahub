# 01 — Competitor Landscape

Competitors are grouped by the job they are hired for. "Direct" means they sell verified project continuity; at the time of writing, **no product was found that does exactly that for small teams**, which is both the opportunity and a warning (the job may not be a category yet).

**Evidence date:** 2026-12-02. Capabilities reflect public documentation; absence of a feature in documentation is marked `UNKNOWN`, not `NO`.

---

## 1. Map

```mermaid
flowchart TB
  subgraph Source platforms
    GH[GitHub]
    GL[GitLab]
    BB[Bitbucket]
    CB[Codeberg]
  end
  subgraph Artifact registries
    JF[JFrog Artifactory]
    SN[Sonatype Nexus]
    CA[AWS CodeArtifact]
    CS[Cloudsmith]
  end
  subgraph Evidence / supply chain
    SG[Sigstore / cosign]
    SL[SLSA + slsa-verifier]
    IT[in-toto / Witness]
    GU[GUAC]
  end
  subgraph Backup / recovery
    VE[Veeam]
    CO[Commvault]
    RU[Rubrik]
    RB[restic / borg / git bundle]
  end
  subgraph Decentralized storage & hosting
    AR[Arweave / ArDrive]
    IR[Irys]
    FI[Filecoin / IPFS / Pinata / Filebase]
    AL[Aleph Cloud]
    FL[Fleek / 4EVERLAND / Spheron]
  end
  subgraph Hosting platforms
    VE2[Vercel]
    NE[Netlify]
    CP[Cloudflare Pages / Workers]
    HE[Heroku]
  end
  P((Permahub target))
  GH --> P
  GL --> P
  JF --> P
  SG --> P
  SL --> P
  VE --> P
  RB --> P
  AR --> P
  P -->|integrates| GH
  P -->|integrates| SG
  P -->|integrates| SL
  P -->|anchors optionally| AR
```

---

## 2. Direct and near-direct competitors

| Player | Job it is hired for | Why it is not verified project continuity |
|---|---|---|
| **GitHub** (repo + Actions + Packages + attestations) | Host source, run CI, store packages, attest builds | Backups are data-level; artifacts expire; no environment capture; no restore drill; attestations assert builds, not restorability |
| **GitLab** (self-managed or SaaS) | All-in-one DevOps, plus instance backup | Instance backup explicitly excludes object storage, Redis and config; no project-level drill or receipt |
| **JFrog Artifactory / Enterprise X** | Universal artifact registry + supply-chain platform | Preserves artifacts and metadata; does not prove a project rebuilds; enterprise pricing and orientation |
| **Sonatype Nexus** | Artifact repository + policy | Same as above; no recovery workflow |
| **Veeam / Commvault / Rubrik / Cohesity** | Enterprise backup, immutability, ransomware recovery | Infrastructure/data-centric; not project-shaped; no "rebuild this repo" semantics for developers; sales-led |
| **ArDrive / Arweave / Irys** | Permanent public storage, pay-once | Durability without operational recovery; no build context, no private data, no verification cadence |
| **Pinata / Filebase / Fleek / 4EVERLAND** | IPFS/Arweave pinning and decentralized hosting | Distribution and pinning; no restore guarantee, no environment capture |

**OBSERVATION** — Every near-direct competitor stops one step short: they preserve **bytes, artifacts or claims**, and leave **rebuildability** to the customer. That single step is the product thesis.

---

## 3. Indirect competitors and substitutes

| Substitute | Cost | Strength | Weakness Permahub can exploit |
|---|---|---|---|
| "Clone and hope" + README | $0 | Zero setup | Untested; fails on env, deps, services |
| `git bundle` + cloud drive | ~$0 | Simple, portable | No verification, no environment, no evidence |
| restic / borg + object storage | ~$1–15/mo | Mature, encrypted, cheap | Data backup only; restore not project-aware |
| GitHub mirror clone + Actions artifacts | $0–$21/user | Integrated | 90-day retention; no drill; no config |
| Docker image + registry | $0–$20/mo | Reproducible runtime | Image ≠ source/build inputs; no project context |
| IaC (Terraform) + runbooks | Tooling cost | Captures infra | Rarely complete; drift; no verification |
| Managed platform (Vercel/Fly/Render) | $0–$20+/mo | Build + deploy integrated | Provider-specific build environment; no portable restore |
| Doing nothing | $0 | No effort | Risk accumulates silently |

**INFERENCE** — The most common competitor is **doing nothing**. Any product must therefore create urgency (drills, receipts, visible failure) rather than wait for demand.

---

## 4. Infrastructure dependencies and potential partners

| Party | Relationship | Notes |
|---|---|---|
| GitHub / GitLab | Channel + dependency | Marketplace/Actions distribution; also the largest bundling threat |
| Cloudflare (Workers, R2, D1) | Infrastructure | Cheap control plane and storage; egress-free R2 makes bundle distribution viable |
| AWS S3 / GCS / Azure Blob | Customer-owned storage | Bring-your-own-bucket portability |
| Sigstore / SLSA / in-toto | Standards | Emit compatible receipts; never fork |
| Arweave / ArDrive Turbo | Optional integrity anchor | Use as a hash/timestamp anchor, not primary storage (see cost and free-tier limits) |
| Docker / Buildpacks / Nix | Build reproducibility | Recipes should target existing toolchains, not invent one |
| Agent platforms (Anthropic, OpenAI, Cursor, GitHub Copilot) | Distribution via MCP | A tool in their ecosystems, not a competitor |
| Backup vendors | Potential acquirers/partners | Their gap is project semantics; Permahub's gap is enterprise trust |

---

## 5. Threat assessment

| Threat | Likelihood (24 mo) | Impact | Early signal to watch |
|---|---|---|---|
| GitHub ships "restore drill" for Actions | Medium | Severe | Changelog entries about artifact retention or recovery |
| GitLab adds project-level recovery evidence | Medium | High | Roadmap items around "instance backup" modernization |
| JFrog bundles environment + recovery metadata | Low-medium | High | Agent/MCP artifact features expanding into runtime |
| Veeam/Rubrik launches developer tier | Low | Medium | SMB/self-serve motions, GitHub integrations |
| ArDrive/Fleek add "verified deploy" | Low | Low-medium | New verification UI in hosting products |
| A startup launches the same wedge | Medium | Medium | YC/Product Hunt launches around "restore drills" |
| Platforms make artifacts durable by default | Low | High | Retention policy changes |

**RECOMMENDATION** — Assume platform bundling within 18–24 months. Build the cross-provider and agency-handover positions, which platforms structurally deprioritize, and integrate deeply enough that being bundled is a distribution event rather than an extinction event.

---

## 6. Competitor conclusions

1. **No direct competitor** sells verified project restore to small teams; the closest are backup suites (wrong buyer) and artifact registries (wrong job).
2. **The strongest competitor is inertia**, followed by GitHub's free bundle.
3. **Differentiation must be executed proof**, not storage, permanence, or provenance (all commoditized).
4. **Distribution** should ride existing surfaces: Git, CI, MCP.
5. **Defensibility** will come from accumulated restore recipes and receipt history, not from infrastructure.
