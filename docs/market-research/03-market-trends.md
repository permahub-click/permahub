# 03 — Market Trends

Only trends with a mechanism and a dated source are included. Each has a "so what" for Permahub and a confidence level.

---

## T1 — AI agents became the primary code producers (FACT, high confidence)

**Evidence:** 90% of professional developers used agents weekly and 68% daily (JetBrains 2026, n≈29k); 65.9% use coding assistants/agents at work (Stack Overflow 2026); ~47% of professional code is fully agent-written, with ~22% of developers above 80% (JetBrains 2026).

**Mechanism:** generation speed exceeds review speed → the volume of unreviewed state per unit time rises → "last known good" becomes the scarce artifact.

**So what:** demand shifts from *editing* and *hosting* toward *checkpointing, comparing and restoring project state*. Permahub should make snapshots cheap enough for agents to trigger automatically and verification cheap enough to run per release.

**Risk to the trend:** agent output quality improves and review tooling catches up; the loss problem shrinks. Mitigation: continuity value persists even with perfect code (dependencies, environments, providers).

---

## T2 — Supply-chain evidence is standardizing and commoditizing (FACT, high)

**Evidence:** SLSA v1.2 approved with Build/Source tracks; Sigstore/cosign underpins npm and PyPI provenance; npm provenance is default with trusted publishing (GA July 2025); PyPI PEP 740 GA November 2024; GitHub artifact attestations available in Actions.

**Mechanism:** signing and provenance become platform features, not products. The remaining hard problem is *executed* evidence (a restore that actually ran), not *asserted* evidence (a statement that a build happened).

**So what:** do not sell "provenance". Emit SLSA/in-toto-compatible attestations for free as table stakes, and sell the **restore receipt** that no standard currently covers.

---

## T3 — CI logs and artifacts are explicitly temporary (FACT, high)

**Evidence:** GitHub Actions artifacts/logs default to 90 days (private repos configurable 1–400 days); artifact storage 500 MB Free / 2 GB Team / 50 GB Enterprise Cloud; GitLab.com Free projects 10 GiB repo+LFS.

**Mechanism:** platforms optimize cost by expiring derived data; users treat CI as durable by accident.

**So what:** "your evidence disappears in 90 days" is a concrete, quantifiable pain. Any continuity product should ingest CI evidence and retain it independently.

---

## T4 — Platform terms and provider state change without notice (FACT, medium frequency)

**Evidence:** Heroku removed free dynos/Postgres and deleted inactive accounts and free databases (2022); Elastic's automation made 63 public repos private in six minutes, breaking pipelines (2024); npm removed a legitimate package (`stylus`, 2025) and wrongly removed 102 packages (2018).

**Mechanism:** centralized control planes can revoke capability without deleting data.

**So what:** portability is a genuine feature, but *not sufficient as a standalone purchase trigger*. It belongs inside a continuity promise ("your restore does not depend on one provider"), not as the headline.

---

## T5 — Decentralized storage is cheap, commoditized, and awkward (FACT, high)

**Evidence:** Filecoin warm storage from $2.50/TiB/month per copy; Arweave/ArDrive pay-once (~$58/GB retail; Turbo ~$44–55/GiB); Irys permanent ~$2.33–2.44/GB one-off; Filebase $0.015/GB-month with free egress; Pinata $20/mo for 1 TB.

**Mechanism:** storage is a price-competitive input. Differentiation cannot live in "we store it permanently".

**So what:** treat permanence as a **storage backend option and an integrity anchor** (hash anchoring), never as the product. This directly contradicts Permahub v1's positioning.

---

## T6 — Agent tool protocols standardized around MCP (FACT, high)

**Evidence:** MCP 2026-07-28 removed protocol sessions and added server discovery, making stateless horizontal scaling practical; Agent Skills and MCP moved to vendor-neutral governance (Linux Foundation AAIF, November 2026); a third-party count reports ~73k registry servers (Nov 2026).

**Mechanism:** a standard tool interface lowers integration cost for every agent vendor at once.

**So what:** shipping an MCP server is now cheap distribution. It is not a moat by itself — every competitor can do it — but its absence would exclude Permahub from agent workflows.

---

## T7 — "Reproducibility" is moving from research virtue to procurement question (OBSERVATION, medium)

**Evidence:** SLSA Source track; SBOM requirements in US federal procurement (per Mordor's market note); EU CRA obligations phasing in from 2027; customer security questionnaires increasingly ask for build provenance.

**Mechanism:** buyers ask vendors to prove how software was built and that it can be maintained.

**So what:** the receipt becomes a sales asset for Permahub's customers, which is a stronger reason to pay than internal peace of mind. Position receipts as *customer-facing evidence*, not just internal insurance.

---

## T8 — Developer tooling is consolidating into platforms (OBSERVATION, medium)

**Evidence:** GitLab's all-in-one positioning; GitHub bundling Actions, Packages, attestations, Copilot, Advanced Security; JFrog adding MCP/agent artifact management and multi-agent support.

**Mechanism:** platforms absorb adjacent point solutions, especially ones with low standalone willingness to pay.

**So what:** Permahub must either (a) own a workflow platforms will not prioritize (cross-provider restore proof), or (b) become an integration inside those platforms. Plan for both: standalone wedge, then marketplace/CI integrations.

---

## T9 — AI infrastructure spending is concentrating on agents, not storage (INFERENCE, medium)

**Evidence:** agent tool downloads and MCP server counts rising sharply (AISI: 5k→177k tools; 80k→14M downloads); venture and platform attention on agent runtimes and orchestration.

**So what:** an "agent-operable continuity layer" can borrow attention and distribution from the agent ecosystem, provided it solves a real agent failure (lost state, unreproducible environment) rather than merely exposing an API.

---

## Trend summary table

| Trend | Direction | Time horizon | Permahub implication |
|---|---|---|---|
| T1 Agent-written code | ↑↑ | Now | Checkpoints + restore for fast-moving state |
| T2 Provenance commoditization | → | Now | Give away attestations; sell executed proof |
| T3 Artifact expiry | → | Now | Ingest CI evidence, retain independently |
| T4 Provider volatility | → | Ongoing | Provider-neutral bundles; anchor hashes |
| T5 Storage commoditization | ↓ price | Now | Storage is an input, not the product |
| T6 MCP standardization | ↑ | 12–24 months | Ship MCP; don't rely on it as moat |
| T7 Reproducibility procurement | ↑ | 2027+ | Receipts as customer-facing evidence |
| T8 Platform consolidation | ↑ | Ongoing | Integrate or be absorbed |
| T9 Agent infrastructure attention | ↑↑ | Now | Borrow distribution; solve a real agent failure |

---

## Counter-trends (reasons the thesis could weaken)

1. **Platforms ship restore verification.** GitHub already owns repo backups, attestations and Actions; adding scheduled restore drills is a plausible roadmap item.
2. **Backup incumbents move down-market.** Veeam/Rubrik already sell "verified recovery" to enterprises and could productize a developer tier.
3. **Agents get durable memory.** If agent platforms persist project context natively, the checkpoint use case narrows to infrastructure state.
4. **Teams accept risk.** If interviews show low loss frequency and low willingness to pay, the category is a feature, not a company.
5. **Verification is harder than expected.** Multi-language, multi-service restores may not generalize beyond a narrow stack set, capping SAM.
