# Permahub — Product Definition Package

**Version:** 1.0 · **Date:** 2026-12-02 · **Status:** Discovery complete; implementation not started

This package is the evidence-backed definition of what Permahub should become. It replaces the "permanent hosting" framing with a **software continuity** product: capture a project's buildable state, verify by execution that it restores, and issue a signed receipt.

> **Start here:** [`product-discovery/FINAL-STRATEGIC-DECISION.md`](product-discovery/FINAL-STRATEGIC-DECISION.md) — the 20-question founder memo.
> **Then read:** [`product-discovery/00-baseline-audit.md`](product-discovery/00-baseline-audit.md) — what actually exists in the repository.

---

## Executive summary

| Question | Answer |
|---|---|
| What is it? | Verified software continuity: snapshot → restore drill → signed receipt |
| Who is it for? | Small product teams (2–20 devs) and agencies (20+ client projects) |
| What pain? | Inability to prove a project can be rebuilt/restored; recovery knowledge is tacit and untested |
| Category | Software continuity & recovery assurance (between artifact management and backup/DR) |
| USP | Proof by execution: the only tool that verifies a real restore and gives you a portable receipt |
| Moat | Restore-recipe corpus + receipt history + workflow embedding (emerging, not existing) |
| MVP | CLI + GitHub Action + minimal control plane for 2 stacks |
| Price | Free · $49 Team · $199 Agency · $1,500+ Enterprise |
| Market | TAM ~$2.0B planning (range $0.6–5.7B) · SAM ~$0.65B · SOM ~$1M ARR in 3 years (base) |
| Confidence | **MEDIUM-LOW** — no primary interviews yet; validation gates G1–G5 defined |

**What changed from the current product:** permanent public Git/static hosting and FlashNS are retired from product scope. The signed-command protocol, content-addressed chunking, Git object verification and integrity serving are preserved as reusable primitives.

---

## Navigation

### Product discovery
- [00 Baseline audit](product-discovery/00-baseline-audit.md) — repository reality, tests, defects
- [01 User research](product-discovery/01-user-research.md) — segments, evidence, open questions
- [02 Personas & JTBD](product-discovery/02-personas-jtbd.md) — five evidence-graded personas
- [03 User journeys](product-discovery/03-user-journeys.md) — lifecycle pain mapping
- [04 Validation plan](product-discovery/04-validation-plan.md) — interviews + 7 experiments
- [**Final strategic decision**](product-discovery/FINAL-STRATEGIC-DECISION.md)

### Market research
- [01 Market landscape](market-research/01-market-landscape.md)
- [02 Market sizing](market-research/02-market-sizing.md) — transparent TAM/SAM/SOM
- [03 Market trends](market-research/03-market-trends.md)
- [04 Market opportunity](market-research/04-market-opportunity.md)

### Competitive intelligence
- [01 Competitor landscape](competitive-intelligence/01-competitor-landscape.md)
- [02 Feature comparison](competitive-intelligence/02-feature-comparison.md)
- [03 Competitive positioning](competitive-intelligence/03-competitive-positioning.md)

### Product strategy
- [01 Strategic options](product-strategy/01-strategic-options.md) — six directions scored
- [02 Positioning](product-strategy/02-positioning.md)
- [03 USP and moat](product-strategy/03-usp-and-moat.md)
- [04 Product vision](product-strategy/04-product-vision.md)
- [05 Business model](product-strategy/05-business-model.md)

### Product definition
- [PRD](product/PRD.md) — requirements with stable IDs
- [Feature matrix](product/FEATURE-MATRIX.md) — P0/P1/P2/OUT
- [Roadmap](product/ROADMAP.md)

### Engineering specification
- [SRS](engineering/SRS.md)
- [Domain model](engineering/DOMAIN-MODEL.md)
- [Data model](engineering/DATA-MODEL.md)
- [State machines](engineering/STATE-MACHINES.md)
- [Schema registry](engineering/SCHEMA-REGISTRY.md) — includes a verified receipt test vector

### Architecture
- [Architecture](architecture/ARCHITECTURE.md)
- [Diagrams](architecture/DIAGRAMS.md)
- [Threat model](architecture/THREAT-MODEL.md)
- [Failure modes](architecture/FAILURE-MODES.md)
- [Cost model](architecture/COST-MODEL.md)
- [ADRs](architecture/ADR/README.md) — 0001–0009

### AI-centered design
- [Design framework](ai/AI-CENTERED-DESIGN-FRAMEWORK.md)
- [Agent interaction model](ai/AGENT-INTERACTION-MODEL.md)
- [Agent capability model](ai/AGENT-CAPABILITY-MODEL.md)
- [AI governance](ai/AI-GOVERNANCE.md)

### UX design
- [UX principles](design/UX-PRINCIPLES.md)
- [Information architecture](design/INFORMATION-ARCHITECTURE.md)
- [User flows](design/USER-FLOWS.md)
- [Wireframes](design/WIREFRAMES.md)
- [Design system](design/DESIGN-SYSTEM.md)
- [Screen specifications](design/SCREEN-SPECIFICATIONS.md)

### Business
- [Pricing strategy](business/PRICING-STRATEGY.md)
- [Unit economics](business/UNIT-ECONOMICS.md)
- [Go-to-market](business/GO-TO-MARKET.md)
- [Growth experiments](business/GROWTH-EXPERIMENTS.md)

### Validation
- [Metrics framework](validation/METRICS-FRAMEWORK.md)
- [Experiment plan](validation/EXPERIMENT-PLAN.md)

### Implementation
- [Implementation plan](implementation/IMPLEMENTATION-PLAN.md)
- [Engineering backlog](implementation/ENGINEERING-BACKLOG.md)
- [Test strategy](implementation/TEST-STRATEGY.md)
- [Release plan](implementation/RELEASE-PLAN.md)

---

## Reading paths

| If you are… | Read |
|---|---|
| The founder, deciding | Final memo → market opportunity → strategic options → unit economics |
| The engineer, building | Baseline audit → SRS → domain/data model → architecture → backlog → test strategy |
| A designer | Personas → journeys → UX principles → IA → flows → wireframes → screen specs |
| An investor | Final memo → market sizing → competitive positioning → business model → unit economics |
| A security reviewer | Threat model → AI governance → failure modes → SRS §7 → test strategy |
| An AI engineer | AI framework → agent interaction → capability model → governance → ADRs 0007/0009 |

---

## Quality gates

| Gate | Result | Evidence |
|---|---|---|
| **1. Research quality** | **PARTIAL** | Market sizing transparent with sources and ranges; competitor claims cited; unknowns disclosed. **No primary interviews** — explicitly stated, with a validation plan. |
| **2. Strategic coherence** | **PASS** | Problem, ICP, category, positioning, USP, moat, model, MVP and non-goals are defined and consistent (strategy docs + final memo). |
| **3. Product completeness** | **PASS** | PRD has stable IDs, user stories, testable acceptance criteria, edge/error states, permissions, explicit non-goals; feature matrix and roadmap align. |
| **4. Technical integrity** | **PARTIAL** | Architecture, domain/data/state models, schemas, crypto contracts, failure modes and 9 ADRs are specified. Not yet verified: Rust/TS schema parity, generated types, and any implementation. |
| **5. AI-centered design integrity** | **PASS** | Ten-stage framework with explicit determinism boundary; capability matrix; scoped tokens; human approvals; prompt-injection controls; no LLM in pass/fail or signing. |
| **6. UX completeness** | **PASS** (documentation) | IA, 11 flows, 9 wireframes, design tokens, screen specs, empty/error/offline states. **Not validated with users.** |
| **7. Implementation readiness** | **PARTIAL** | Traceable backlog (~190 ideal days), vertical slice, test gates and rollback plan. No running prototype; the existing repo has 2 failing CLI tests and Worker tests that cannot run offline. |

**Bottom line:** the package is internally coherent and implementation-ready as a *plan*, but the two gates that matter most — primary research and a working vertical slice — are not yet satisfied.

---

## What we verified in the repository

| Check | Result |
|---|---|
| Typecheck (5 workspaces) | PASS, 0 errors |
| Shared + CLI tests | 24 pass, **2 fail** (HOME override under Bun) |
| Worker integration tests | **Cannot run** (remote KV requires Wrangler login) |
| Rust helper tests | **Not run** (no Rust toolchain) |
| Receipt canonicalization/signature | Verified with a deterministic Ed25519 test vector generated from the repo's own implementation |
| Live site claims | Read and compared to code; 95 KB/asset and public-by-default confirmed |

---

## The five decisions that matter

1. **Reposition** from permanent hosting to verified continuity (ADR-0001).
2. **Verification runs in customer CI**, not a runner fleet (ADR-0003).
3. **BYO storage by default**, managed storage as convenience (ADR-0004).
4. **Freeze the receipt format** and publish an open verifier (ADR-0006, 0009).
5. **No LLM in the critical path** of pass/fail or signing (ADR-0007).

---

## Limitations of this package

- No customer interviews, surveys, usability tests or pricing conversations were conducted.
- Market sizes are models built from public data; analyst reports disagree by 3–6× on the same category.
- Competitor capabilities reflect public documentation as of 2026-12-02 and may be incomplete.
- No code was written for the new product; the repository remains at `deef923`.
- Legal review (permanence claims, DPA, liability for "verified") has not been performed.
