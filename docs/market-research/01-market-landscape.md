# 01 — Market Landscape

**Question:** which market should Permahub compete in, given that its durable primitive is *verifiable preservation of software state*, not storage bytes?

**Answer (RECOMMENDATION):** the intersection of **artifact/repository management** and **backup & disaster recovery**, narrowed to project-level **software continuity and recovery assurance**. It is not the "permanent storage" or "web3 hosting" market.

---

## 1. Candidate categories and why they are or are not the market

| Category | What buyers purchase | 2025 size (published estimates) | Fit for Permahub | Verdict |
|---|---|---|---|---|
| **Artifact repository / registry** | Store, version and distribute binaries, packages, containers | $1.43B (FMI), $1.61B (TBRC), $862M (Research&Markets, narrower definition) | Adjacent: shares "preserve artifacts", lacks "prove recovery" | **Adjacent / feature donor** |
| **Software supply-chain security** | Provenance, SBOM, signing, policy, vulnerability gates | $5.53B (Mordor), $2.95B (Meticulous), $1.76B (Emergen) — irreconcilable definitions | Adjacent: shares evidence/attestation, sold to security buyers | **Adjacent, later** |
| **Backup & disaster recovery software** | Copy, retain and restore data/infrastructure | $10.63B (Mordor enterprise), $6.24B (MRI), $34.26B (TBRC, broad solutions) | Closest budget line for "recovery", but enterprise/infra-centric | **Budget source, not identity** |
| **Repository hosting (Git)** | Host, review and collaborate on source | Not separately sized; GitHub 180M accounts, 630M repos | Substitute and channel, not a market to enter | **Platform dependency** |
| **Digital preservation** | Keep cultural/records content readable over decades | Small, institution-funded | Wrong buyer, wrong time horizon | **Reject** |
| **Decentralized storage / web3 hosting** | Pay-once permanence, censorship resistance | Commodity; Irys ~$2.33/GB one-off, Arweave ~$58/GB, Filecoin $2.50/TiB/mo | This is what Permahub v1 is, and it is a **feature**, not a category | **Reject as identity** |
| **AI agent infrastructure** | Tools, memory, context and execution for agents | Fast-growing, poorly measured; MCP registry ~73k servers (third-party) | Distribution and differentiation channel | **Channel, not category** |
| **Developer backup tools** (restic/borg, repo mirrors) | Cheap copies | Fragmented, mostly free/OSS | Substitute at the low end | **Substitute** |

**OBSERVATION** — Published sizes for the same category differ by 3–6× depending on definition (e.g. supply-chain security at $1.76B vs $5.53B). Any market sizing that cites a single report without showing its definition is unusable. `docs/market-research/02-market-sizing.md` therefore builds a bottom-up model and uses reports only as cross-checks.

---

## 2. Market structure

```mermaid
flowchart TB
  subgraph Adjacent budgets
    A[Artifact repositories<br/>JFrog, Sonatype, GitHub Packages, CodeArtifact]
    B[Backup & DR<br/>Veeam, Commvault, Rubrik, cloud snapshots]
    C[Supply-chain security<br/>Sigstore, SLSA, Chainguard, Endor, Socket]
  end
  subgraph Current substitutes
    D[Git hosting + CI artifacts<br/>GitHub, GitLab]
    E[DIY scripts + object storage<br/>S3/R2 + restic/borg]
    F[Do nothing]
  end
  G((Permahub target:<br/>verified project continuity<br/>for small teams & agencies))
  A -->|artifact half| G
  B -->|recovery budget| G
  C -->|evidence half| G
  D -->|source + pipeline| G
  E -->|cheap copies| G
  F -->|unmet risk| G
```

**Structural gap:** artifact tools preserve *what was built*; backup tools preserve *data*; security tools preserve *claims about builds*. None of them owns the question **"can this project be rebuilt and run again, and can I prove it?"** That question spans all three budgets and is currently answered by tribal knowledge.

---

## 3. Buyer map

| Buyer | Budget line | Trigger | Sales motion | Permahub fit now |
|---|---|---|---|---|
| Technical founder / CTO (2–20 devs) | Tooling / infra, card | Incident, audit, fundraise, key hire | Self-serve + founder-led | **Best** |
| Agency technical director | Delivery cost, client-billable | Contractor churn, client handover | Self-serve + template | **Best** |
| Platform / DevOps lead | Backup/DR, registry | Compliance, drill failure, migration | Sales-assisted | Later |
| Security / compliance | Supply chain security | Regulation, customer questionnaire | Enterprise | Later |
| OSS maintainer | None | Registry incident | Community | Credibility only |

**INFERENCE** — The only buyer who can adopt in a week without procurement is the technical founder/agency director. That constrains the initial product: no SSO requirement, no certification requirement, one credit card, visible value in the first session.

---

## 4. Channel structure

| Channel | Reach | Cost | Fit |
|---|---|---|---|
| CLI + open-source core | Developers, agents, CI | Low | **Primary** |
| GitHub Marketplace / Actions | Teams already in CI | Low | **Primary** |
| MCP registry / agent ecosystems | AI-heavy developers | Low | **Primary (differentiator)** |
| Founder content (post-mortems, restore drills) | Technical audience | Medium | High |
| Agency partnerships / white-label | Many projects per deal | Medium | High |
| Cloud marketplaces (AWS/GCP/Azure) | Enterprise procurement | High | Later |
| Paid search | Broad | High CAC | Low initially |

---

## 5. Regulatory and standards context

| Development | Status (accessed 2026-12-02) | Implication |
|---|---|---|
| SLSA specification v1.2 | Approved; Build and Source tracks; provenance attestations | A ready vocabulary for "evidence about how software was produced"; Permahub should emit compatible receipts, not invent a format |
| Sigstore / cosign | De facto signing and transparency infrastructure; underpins npm, PyPI and GitHub attestations | Do not rebuild signing; integrate |
| npm provenance + PyPI attestations | npm provenance default with trusted publishing (GA July 2025); PyPI PEP 740 GA November 2024 | Package-level provenance is becoming free and default → weak differentiation there |
| MCP 2026-07-28 | Stateless servers, tasks extension, server discovery | Agent-operable APIs are now practical and standard-shaped |
| EU Cyber Resilience Act | In force; main obligations phase in from 2027 | Raises demand for software evidence, mostly at vendors >50 staff; not an SMB trigger yet |
| GitHub Actions retention | 90-day default; 1–400 days configurable | Creates recurring, predictable loss of CI evidence |

**INFERENCE** — Standards are commoditizing *signing* and *provenance claims*. What remains scarce is **executed proof of recovery**. That is the defensible place to sit.

---

## 6. Market barriers

| Barrier | Severity | Mitigation |
|---|---|---|
| "GitHub is free and good enough" | High | Do not compete on hosting; compete on proof of recovery |
| Backup is perceived as insurance (buy after loss) | High | Sell the *drill/receipt* as an always-on assurance artifact, and use incident content to create urgency |
| Trust in a small vendor's "verified" claim | High | Open verifier, customer-signed receipts, published methodology |
| Stack diversity (every project is different) | High | Start with 2 stacks; make recipes community-extensible |
| Verification compute cost | Medium | Run in customer CI; cache; weekly cadence |
| Storage economics | Low | Pass through / bring-your-own bucket |
| Incumbent expansion (GitHub, GitLab, JFrog) | High | Move faster on the *restore proof* workflow than platform teams can prioritize |

---

## 7. Market conclusion

**RECOMMENDATION** — Enter as a **new sub-category inside the recovery budget**, described in the buyer's language ("prove you can restore"), powered by artifact-grade integrity, and distributed through developer/agent tooling. Treat artifact repositories, backup suites and supply-chain platforms as adjacent budget owners and future integration partners, not as markets to imitate.
