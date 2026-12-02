# 01 — User Research: Who Hurts, How Much, and What We Actually Know

**Status:** Secondary research only. **No primary customer interviews, surveys or usability sessions were conducted for this mission.** Every statement below is therefore limited to published evidence, observable product behaviour, and explicit inference. Anything that would normally come from interviews is marked `HYPOTHESIS` or `UNKNOWN` and is scheduled in `04-validation-plan.md`.

**Research window:** sources published 2016–2026, accessed 2026-12-02.

---

## 1. Method and evidence standard

| Evidence class | Used for | Weight |
|---|---|---|
| Primary vendor documentation (pricing, limits, APIs) | Capability and cost facts about alternatives | High for *what a tool does*, not for *what users need* |
| Standards bodies (SLSA, MCP, IETF-style specs) | Direction of the ecosystem | High |
| Large developer surveys (Stack Overflow 2025/2026, JetBrains 2026, GitHub Octoverse 2025, SlashData) | Population, adoption, workflow shifts | Medium-high; self-selection and sponsor bias |
| Public incident reports and post-mortems (npm, Elastic, Heroku) | Existence and mechanics of failure | High for the incident, low for frequency |
| Community discussion / reviews | Vocabulary of frustration | Low; not systematically sampled here, so not cited as representative |
| This repository and the live site | What Permahub currently promises and enforces | Definitive |

**Explicit limitation:** developer surveys measure *tool usage*, not *willingness to pay for continuity*. There is no public dataset that quantifies "spend on software project recovery." Any market sizing in `docs/market-research/` must therefore be an explicit model, not a citation.

---

## 2. The structural shift that frames every segment

**FACT** — AI coding agents became a mainstream work tool between 2025 and 2026:
- Stack Overflow 2026: 65.9% of respondents use AI coding assistants or coding agents at work; 26.2% use AI agents or automated workflows; 83% use at least one AI tool. ([survey.stackoverflow.co/2026](https://survey.stackoverflow.co/2026/ai/data/ai-select))
- JetBrains Developer Ecosystem 2026 (n≈29k): 90% of professional developers used AI coding agents at work at least weekly, 68% daily. ([blog.jetbrains.com](https://blog.jetbrains.com/research/2026/08/ai-coding-agent-adoption-2026))
- JetBrains 2026: professional developers report ~47% of their code is fully agent-written; ~22% of developers have >80% agent-generated code. ([blog.jetbrains.com](https://blog.jetbrains.com/research/2026/08/how-much-code-do-developers-really-let-agents-write))
- GitHub Octoverse 2025: 180M+ developer accounts, 630M repositories, +121M repositories in 2025; 1.1M public repos use an LLM SDK (+178% YoY). ([github.blog](https://github.blog/2025-10-28-octoverse-a-new-developer-joins-github-every-second-as-ai-leads-typescript-to-1/))

**INFERENCE** — When most code is generated faster than humans review it, the scarce resource shifts from *writing code* to *knowing what state the project is in and being able to get back to a known-good one*. That is a continuity problem, not a storage problem. This is the single most important research signal for Permahub, and it is the one the current product does not address.

**HYPOTHESIS H1** — AI-heavy developers experience a *new* class of loss that traditional Git does not cover: uncommitted agent work, environment drift, lost prompts/decisions, dependency resolution that no longer reproduces, and deployments whose build recipe exists only in a chat session. If H1 holds, it is a wedge with rising frequency and no incumbent.

---

## 3. Candidate segments, assessed

Scoring: **Pain** (intensity × frequency), **Recognized?** (does the buyer already name the problem), **Pays?** (evidence of budget), **Reach** (can a startup reach them), each 1–5. These are analyst judgments (`INFERENCE`), not measurements.

| # | Segment | Pain | Recognized? | Pays? | Reach | Assessment |
|---|---|---:|---:|---:|---:|---|
| 1 | Independent developers / vibe coders | 4 | 2 | 1 | 5 | Large, loud, low willingness to pay. Good for adoption, bad for revenue. |
| 2 | AI-assisted software builders | 4 | 2 | 2 | 4 | Rising fast; the loss is real but attributed to "my own mistake". |
| 3 | AI coding agent users (professional) | 5 | 3 | 3 | 4 | Best fit for an agent-operable product; budget sits with employer. |
| 4 | Open-source maintainers | 3 | 4 | 1 | 3 | High recognition (supply-chain attacks), near-zero budget. Standards-driven, not purchase-driven. |
| 5 | Small software teams (2–20 devs) | 4 | 3 | 4 | 4 | **Strongest commercial candidate**: real production risk, a decider who feels it, card-sized budget. |
| 6 | Agencies / consultancies | 5 | 4 | 4 | 4 | Many small projects, contractor churn, client handover obligations. **Second strongest.** |
| 7 | DevOps / platform engineering | 4 | 5 | 5 | 2 | They already buy backup/DR and artifact registries; long sales cycles, high bar. Later. |
| 8 | Startups with critical projects | 4 | 3 | 4 | 4 | Overlaps #5; buyer is founder/CTO. Best early design partners. |
| 9 | Preservation / audit-driven orgs | 3 | 5 | 5 | 1 | Regulated, procurement-heavy, needs certifications Permahub does not have. Not an initial market. |
| 10 | Vendor-lock-in–concerned orgs | 3 | 4 | 3 | 2 | Belief-driven; often buys "multi-cloud" from incumbents. Hard to reach as a startup. |

**RECOMMENDATION** — Start with **#5 small software teams** and **#6 agencies**, using **#3 AI-agent-heavy professionals** as the adoption vector. Do not start with hobbyists (#1) or the OSS community (#4): they generate usage and goodwill but not revenue, and they will pull the product toward free permanent hosting — the current trap.

---

## 4. Segment-by-segment evidence

### 4.1 Small software teams and startups

**FACT — Artifacts and CI records are ephemeral by default.** GitHub Actions artifacts and logs default to 90-day retention (private repos configurable up to 400 days); artifact storage is 500 MB on Free, 2 GB on Team, 50 GB on Enterprise Cloud. ([GitHub docs: retention](https://docs.github.com/en/organizations/managing-organization-settings/configuring-the-retention-period-for-github-actions-artifacts-and-logs-in-your-organization), [Actions limits](https://docs.github.com/en/actions/reference/limits))

**FACT — A repository backup is not a recovery capability.** GitHub's own backup guidance covers mirror clones, migration archives and third-party tools, and explicitly notes that different options include different data depending on whether you need to *restore*. ([GitHub docs: backing up a repository](https://docs.github.com/en/repositories/archiving-a-github-repository/backing-up-a-repository))

**FACT — Even first-party backups are partial.** GitLab's self-managed backup includes database, Git repos, LFS, CI artifacts and logs, package registry and container images, Terraform states and Pages content — but explicitly **excludes** object storage, Redis/Sidekiq jobs, and configuration files, which must be backed up separately. ([GitLab docs: back up GitLab](https://docs.gitlab.com/administration/backup_restore/backup_gitlab))

**OBSERVATION** — Across these documents the industry defines backup as *copying data*, and leaves *"can we actually rebuild and run it?"* to the customer. That gap is the strategic opening.

**HYPOTHESIS H2** — A small team that has never run a restore drill cannot answer "how long until we are back?" and knows it. The anxiety is present but unquantified, so it does not appear in tool budgets until an incident.

### 4.2 Agencies and consultancies

**INFERENCE** — An agency's risk is multiplied by client count: N projects × M contractors × handover obligations. The loss event is not only data loss but *inability to resume a client's project after the contractor who built it leaves*, and *inability to prove to a client what was delivered*.

**FACT (mechanism)** — Elastic's October 2024 incident shows how a single automation mistake made 63 public repositories private within six minutes, breaking internal and external build pipelines. ([elastic.co](http://elastic.co/blog/starless-github-repos)) The lesson generalizes: access/state changes at a provider can remove capability without deleting data.

**HYPOTHESIS H3** — Agencies will pay for *handover-grade* continuity: a per-client artifact bundle plus a verified restore, because it reduces onboarding time and contractual risk. Price tolerance likely per-project, not per-seat.

### 4.3 AI-agent-heavy developers

**FACT** — Agent tooling is becoming action-oriented and unconstrained: a UK AISI study of ~177,000 MCP tools found action-enabling tools rose from 24% to 65% of monthly downloads over 16 months, and 95% of general-purpose tool downloads involved action capabilities. ([aisi.gov.uk](http://www.aisi.gov.uk/blog/how-are-ai-agents-used-evidence-from-177000-ai-agent-tools))

**FACT** — MCP is now a governed standard with stateless servers (2026-07-28 revision) and a large registry; one third-party count reports 73,469 registry servers as of 2026-11-25. ([modelcontextprotocol.io](https://modelcontextprotocol.io/specification/2026-07-28), [gravity.fast count](https://gravity.fast/data/mcp-adoption-statistics) — third-party, label as such)

**INFERENCE** — Agents will increasingly be the *operators* of infrastructure. A continuity product that only has a web UI will be invisible to this segment; one with a deterministic CLI + MCP tools + scoped credentials can be adopted inside an agent loop.

**UNKNOWN** — Whether agents *themselves* are buyers (via budgets delegated by humans) in 2026–2027. Treat "agent-native distribution" as a hypothesis, not a market.

### 4.4 Open source maintainers

**FACT — Supply-chain incidents are documented and recurring:** left-pad unpublishing broke thousands of builds in 2016 ([npm blog](https://blog.npmjs.org/post/141577284765/kik-left-pad-and-npm)); npm accidentally removed all versions of `stylus` in July 2025, breaking pipelines ([bleepingcomputer](https://www.bleepingcomputer.com/news/security/npm-accidentally-removes-stylus-package-breaks-builds-and-pipelines/)); npm wrongly removed 102 packages of a user in 2018 ([npm incident report](https://blog.npmjs.org/post/169582189317/incident-report-npm-inc-operations-incident-of)).

**OBSERVATION** — The ecosystem response to these incidents was *standards and free infrastructure* (Sigstore, SLSA, provenance in npm/PyPI), not paid products. **INFERENCE:** this segment validates the problem and will not fund the solution.

### 4.5 Platform engineering and regulated buyers

**FACT** — Enterprise backup/DR is a large, established category with incumbent vendors (Veeam, Commvault, Rubrik, Cohesity) and market estimates in the $6–11B range for software alone. ([Mordor](https://www.mordorintelligence.com/industry-reports/enterprise-backup-and-recovery-software-market), [Market Research Intellect](https://www.marketresearchintellect.com/product/backup-and-disaster-recovery-software-market))

**INFERENCE** — Platform teams are the eventual expansion market, but they buy through security review, SSO, audit logs, SLAs and certifications. Selling there before a self-serve wedge exists would consume the company.

---

## 5. Jobs To Be Done (evidence-anchored)

Statements are `HYPOTHESIS` unless marked otherwise; each names the evidence that makes it plausible.

| ID | Job statement | Segment | Evidence anchor | Confidence |
|---|---|---|---|---|
| J1 | "When a deploy or migration goes wrong, I want to return the project to a known-good buildable state, so I can restore service without reconstructing the environment by hand." | Small team, agency | GitLab backup explicitly excludes config/object storage; GitHub backup docs distinguish data from restore | High |
| J2 | "When an agent or a teammate changes a lot of code quickly, I want a checkpoint I can trust, so I can keep velocity without losing the last good state." | AI-heavy dev, small team | 47% agent-written code (JetBrains 2026); agents act on external systems (AISI) | Medium |
| J3 | "When I hand a project to a client or a new contractor, I want a single package that rebuilds it, so handover takes hours, not weeks." | Agency | Inference from contractor churn; no direct dataset | Medium |
| J4 | "When CI artifacts expire or a registry removes a package, I want the exact inputs preserved, so an old release remains reproducible." | Maintainer, small team | 90-day artifact retention; left-pad/stylus removals | High |
| J5 | "When I publish a release, I want evidence of exactly what was built and from what, so I can answer a customer or auditor." | Small team → enterprise | SLSA provenance, npm attestations, EU CRA trajectory | High (need), Medium (willingness to pay now) |
| J6 | "When my provider changes terms or has an outage, I want my project's continuity to not depend on them, so I keep operating." | All technical | Heroku free-tier removal and account deletion; Elastic incident | High (event), Low (purchase trigger alone) |

**Anti-jobs (explicitly not hiring Permahub for):** "host my marketing site for free forever", "give me a decentralized identity", "replace GitHub", "let me browse web3 files". These are the jobs the current product is positioned for, and they are weak.

---

## 6. What people do today (the real competitive set)

| Need | Current behaviour | Why it is insufficient |
|---|---|---|
| Keep source | GitHub/GitLab free private repos, laptop clone | Git only; no environment, no build recipe, no verification; provider account can be lost |
| Keep build outputs | CI artifacts (expire), container registry (cost, retention), S3 bucket (manual) | Not linked to a restorable project state; retention and cost decisions made per tool |
| Recover | "Clone and hope"; wiki/README notes; tribal knowledge | Untested; the person who knew is gone |
| Prove what shipped | Tags, changelogs, SBOM if regulated | Rarely binds source → build → artifact → deployment |
| Survive provider loss | Occasional mirror clone; "we should back up" | No schedule, no drill, no evidence |
| Preserve permanently | Arweave/IPFS pinning, Internet Archive, Arctic Code Vault | Public-only, awkward, no operational recovery; permanence ≠ availability ≠ rebuildability |

**OBSERVATION** — The market is not empty; it is *fragmented across the lifecycle*. Each tool owns one link. Nobody sells the chain plus the proof.

---

## 7. Where the current Permahub product fails its own users

Observed from the repo and live site (`FACT`):

1. **95,000-byte per-asset ceiling** and a documented **~10 MiB lifetime free upload allowance** (wallet and IP range) → most real sites cannot be hosted.
2. **Public and permanent by construction** → secrets, client code and personal data are excluded; README warns users not to upload them.
3. **Key-only identity with no recovery** → a lost `key.json` means lost control of the namespace; no account recovery, no team.
4. **No restore path** → deployment is a pointer; the build recipe is not stored.
5. **Custom TLDs need a local resolver** for most users → the "no DNS setup" promise holds only for `*.permahub.click` aliases.

**INFERENCE** — The current product's ideal user is a hobbyist who wants a permanent public static site under 10 MiB and is comfortable with CLI keys. That user exists, is poorly monetizable, and is already served by GitHub Pages (1 GB site, 100 GB/month soft bandwidth, free) and Cloudflare Pages.

---

## 8. Competitive alternatives users actually trust (research input to Phase IV)

| Alternative | Evidence of fit | Why users pick it |
|---|---|---|
| GitHub / GitLab free tiers | Unlimited private repos (GitHub Free); 10 GiB per project on GitLab Free | Zero cost, zero setup, social graph |
| GitHub Pages / Cloudflare Pages / Netlify / Vercel | GitHub Pages: 1 GB site, 100 GB/mo soft bandwidth | Free hosting integrated with Git |
| S3/R2 + a script | R2: $0.015/GB-month, free egress | Cheap, controllable, no lock-in to a startup |
| Backups (Veeam, restic, borg, `git bundle`) | Mature, cheap | Familiar; but no restore verification |
| IPFS pinning / Arweave | Pinata $20/mo for 1 TB; Filebase $7.50/mo for 500 GB; ArDrive pay-once | Content addressing, "permanent" narrative |
| Doing nothing | Most common | No perceived urgency until an incident |

**UNKNOWN** — The actual distribution of "doing nothing" vs. any paid alternative. This is a primary-research question, not a desk question.

---

## 9. Synthesis: the three candidate problems

| Problem | Who feels it | Evidence strength | Current spend | Verdict |
|---|---|---|---|---|
| **P1: Permanent public hosting is fragile/expensive elsewhere** | Hobbyists, web3 users | Medium (product exists, users exist) | ~$0 (free tiers) | **Reject as primary.** No budget, incumbents free, structural limits. |
| **P2: Software projects cannot be provably restored** | Small teams, agencies, platform teams | High (industry defines backup as copy; drills are rare; incidents documented) | Budget exists in backup/DR, but not at project level | **Pursue.** Clear gap, identifiable buyer, recurring need. |
| **P3: AI agents lose project context between sessions** | AI-heavy devs, agent platforms | Medium and rising (adoption data strong; loss data anecdotal) | Agent tool budgets growing | **Pursue as wedge/feature**, not as the whole company yet. |

**RECOMMENDATION R1** — Reframe Permahub from "permanent hosting" (P1) to **verified software continuity** (P2), with agent-operability (P3) as the distribution and differentiation mechanism. Validate P2 with agencies/small teams before building agent features beyond a CLI + MCP surface.

---

## 10. Open research questions

1. How often do small teams actually attempt a restore, and what does failure cost (hours, revenue, client trust)?
2. Who owns "recovery" today — founder, eng lead, DevOps contractor? Is there a budget line?
3. What would a team pay per project per month for a *verified* restore vs. plain backup?
4. Do agencies already produce handover packages manually? What is in them?
5. Does an agent-readable continuity manifest change agent behaviour enough to matter?
6. Is "verified" credible from a startup, or does it require a third-party attestation brand?
7. What is the minimum stack coverage (Node/Python/Postgres/Docker) for the first 10 customers?
8. Would customers accept storing bundles in *their own* bucket (trust win) if it means setup work (friction loss)?

These feed `04-validation-plan.md`.
