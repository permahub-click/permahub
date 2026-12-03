# 02 — Market and Competitor Audit

**Purpose:** re-test every competitive claim in the package against current primary sources, then re-size the market using organizations and projects rather than developer headcount.

**Evidence date:** 2026-12-03. All pricing is list price from vendor pages unless stated. Where a capability is not documented it is marked `UNKNOWN`, not `NO` — the prior package mostly did this correctly and that standard is preserved.

---

## 1. The claim under test

> "Permahub is the only continuity tool that proves a project restores by actually restoring it — in a clean environment, on a schedule — and gives you a signed receipt you can show a customer, a contractor or an auditor."
> — `docs/product-strategy/03-usp-and-moat.md` §1

**Verdict: `FALSE` as written** (`RT-001`). It is false on "only" and misleading on "proves".

---

## 2. Products that already execute restore or recovery verification

| Product | What it actually executes | Evidence artifact | Status |
|---|---|---|---|
| **GitProtect (Xopero)** | Scheduled repository + metadata backup; **"cost-free test restore to an empty sandbox environment"**; **"risk-free DR testing to a sandbox environment to guarantee near-zero RTO"**; point-in-time restore; any-to-any restore (GitHub↔GitLab↔Bitbucket↔Azure DevOps), local machine | Daily SLA reports, immutable audit logs, exportable logs, DR test results | **Direct threat.** Already does executed restore testing for source. Does *not* re-run the build. |
| **Veeam Backup & Replication — SureBackup** | **"Full recoverability testing"**: boots machines from backup in an isolated virtual lab, runs heartbeat/ping/application tests, validates backup file CRC, then produces a report and emails it. Scheduled or manual. | SureBackup job report; Veeam ONE "Recovery Verification Overview" report with per-VM pass/fail | **Direct threat at infrastructure layer.** This is literally "verify restore by executing it, scheduled, with a report". |
| **Veeam Recovery Orchestrator** | "Automate checks and tests… schedule checks and tests to automate the verification of recovery plans, with isolated test labs and comprehensive readiness checks"; RPO/RTO achievement dashboards | "Automatically updated reports for recovery plan checks, tests and executions, ensuring requirements for compliance and audit are met" | **Direct threat**, enterprise buyer, explicit audit framing |
| **AWS Resilience Hub** (next-gen, 2026) | Pre-configured **resilience tests** using AWS FIS: AZ impairment, region impairment, dependency failure; **evaluates results against success criteria and RTO → pass/fail**; auto-generates a report per run | Resilience test report in console | **Direct threat at workload layer**, from a vendor every target customer already uses |
| **AWS Fault Injection Service / Azure Chaos Studio** | Fault injection experiments; Chaos Studio "Scenario" runs produce "a Scenario report… download and share it as evidence for architecture reviews, audits, and post-incident retros" | Scenario report | **Direct threat at system layer**; explicitly positions reports as audit evidence |
| **Rubrik** | Live Mount + API-driven application validation in a sandbox (documented customer-built workflow, e.g. Pester tests against a live-mounted SQL Server, JSON output, 62 s end-to-end) | Customer-built JSON/dashboard output | **Partial.** Capability exists; not packaged as a verification product. |
| **Rewind Backups for GitHub (ex-BackHub)** | Daily backup + **one-click restore** of repos/metadata/LFS-on-request; version compare before restore. Restores, does not *verify* by re-running anything | Restore audit log | **Substitute on restore**, not on verification |
| **Cloudback** | Daily backup of repos, issues, PRs, releases, LFS, ProjectsV2; BYO storage across 10 configs; self-service restore; has an MCP server and Terraform provider | Audit trail | **Substitute**, cheap, technically modern |
| **BackupLABS** | GitHub/GitLab/Jira/Notion backup, per-repo pricing, restore into GitHub or as zip | — | **Substitute** |
| **GitHub native** | Repo + Actions + Packages + artifact attestations; artifacts default 90 days (configurable to 400 for private); mirror clone / migration archive documented | Artifact attestations (build provenance) | **Complement and the largest bundling threat** |
| **GitLab native** | Instance backup includes DB, repos, LFS, CI artifacts/logs, registry, Terraform state, Pages; **excludes object storage, Redis/Sidekiq, `/etc/gitlab`, hooks, TLS keys** | Backup archive | **Complement**; confirms the gap the package cites |
| **Nix / NixOS / Guix + Software Heritage + Disarchive** | Reproducible build + environment reconstruction from a lockfile; Guix **falls back to Software Heritage automatically** when a source URL dies, using intrinsic (content) identifiers; Disarchive rebuilds bit-identical tarballs | SWHID (ISO/IEC 18670) intrinsic identifiers | **Strongest technical substitute for "environment + source recovery"**, free, and it actually solves "the registry removed the package" |
| **devcontainers / Devbox / Dagger / Earthly** | Declarative, versioned development environment; reproducible build graphs with content-addressed caching | `devcontainer.json`, `flake.lock` | **Substitute for environment capture**, already in developers' repos |
| **Sigstore / cosign / SLSA / in-toto / Witness** | Signing, transparency log, provenance attestations; free and already wired into npm, PyPI, GitHub | Attestation bundles, Rekor entries | **Complement** for the evidence layer; **substitute** for "a signed artifact you can show an auditor" |

**Count of products that execute restore or recovery verification today: at least five** (GitProtect, Veeam SureBackup, Veeam Recovery Orchestrator, AWS Resilience Hub, Azure Chaos Studio), of which **three produce scheduled pass/fail reports explicitly framed as audit evidence.**

### 2.1 The only claim that survives

No reviewed product performs **all** of the following in one artifact:

1. capture **source + build recipe + declared environment + service shape** as a portable, provider-neutral bundle;
2. **re-execute the build** from that bundle in a clean environment (not merely restore files);
3. run **declared behavioural checks**;
4. emit evidence **verifiable offline by a third party with no account**, under a **published, frozen schema**.

That is a real gap. It is narrower than "no one verifies restores", it is a *build* claim rather than a *recovery* claim, and it is the only version of the USP that should be used. Even then, the "signed receipt" component is weakly differentiated against Sigstore/SLSA, which are free.

---

## 3. Corrected competitor taxonomy

The prior package's taxonomy mixed direct competitors, substitutes and infrastructure. Corrected:

### 3.1 Direct competitors (same job, same buyer, overlapping claim)
- **GitProtect / Xopero** — closest on "executed restore testing, scheduled, evidence, BYO storage, small-team price". Weakness: stops at repository restore; no build verification.
- **Rewind Backups for GitHub** — closest on price and one-click restore; no verification.
- **Cloudback** — closest on modern developer surface (MCP server, Terraform provider, BYO storage, per-repo pricing).
- **GitHub itself** — the bundling threat; free, and already owns the source-of-truth position.

### 3.2 Adjacent competitors (different buyer, same verb)
- **Veeam (SureBackup / Recovery Orchestrator), Rubrik, Commvault, Cohesity** — own the "verified recovery" phrase and the audit budget. They will not sell to a 6-person team, but a CTO who already owns Veeam will ask why they need Permahub.
- **AWS Resilience Hub / FIS, Azure Chaos Studio, Gremlin** — own "automated recovery testing with a report", at the workload layer, from vendors already in the account.

### 3.3 Substitutes (the real competition)
- **Doing nothing** (still the modal behaviour).
- **The satisficing bundle**: GitHub private repo + 400-day artifact retention + a `README` + `devcontainer.json` + `git bundle` on a schedule. Cost ≈ $0. Solves maybe 60% of the *perceived* problem.
- **Nix/Guix + Software Heritage** for the "the package/registry vanished" failure mode — and it solves it better than Permahub's lockfile-only bundle will.
- **restic/borg + a bucket**; **Docker image + registry**; **Terraform + runbook**.

### 3.4 Complementary infrastructure and partners
- GitHub/GitLab (distribution, and the bundling threat)
- Cloudflare R2 / AWS S3 (BYO storage)
- Sigstore / SLSA / in-toto (evidence interop — emit, never fork)
- Software Heritage / SWHID (source fallback and intrinsic identity — a genuinely interesting integration, not a competitor)
- Container registries (base images)
- Agent platforms via MCP (distribution only)

**Correction to the prior package:** it classified backup vendors as "potential partners/acquirers". Given that Veeam already ships the exact capability at the exact phrase ("recovery verification"), they are better understood as **the incumbent that proves the job is real and the price ceiling is enterprise** — i.e. evidence *for* the thesis and *against* the small-team price point.

---

## 4. Reassessing the white-space map

The prior quadrant (`03-competitive-positioning.md` §1) plots "artifact-centric → recovery-centric" against "single provider → provider neutral", and places Permahub at (0.85, 0.90) with nothing nearby.

**Problems:**

1. **The axes are chosen to produce the answer.** "Recovery-centric" and "provider-neutral" are the two attributes Permahub intends to have. Any product can be placed in a corner by selecting the axes it maximises.
2. **GitProtect is missing from the map entirely.** It would plot at roughly (0.55, 0.75) — restore testing plus BYO storage across five storage backends. That single omission is what makes the corner look empty.
3. **Software Heritage / Guix** would plot at (0.45, 0.95) on portability with real intrinsic identifiers, and are free.
4. **AWS Resilience Hub** would plot at (0.80, 0.25) — genuinely recovery-centric, genuinely single-provider, genuinely free with the account.

**Corrected position:** Permahub is not in empty space. It is in a **narrow, contested strip**: build-level (not file-level) verification, cross-provider, offline-verifiable. The nearest neighbour on the left is GitProtect; on the right is Veeam; below is AWS; above is Nix/Software Heritage. "Nobody occupies the corner" was an artefact of the axis choice, not a finding.

---

## 5. The strongest existing substitute, including DIY

Ranked by how much of the job they actually cover for the target buyer:

| Rank | Substitute | Cost to a 6-person team | Coverage of the job | Why it wins |
|---|---|---:|---|---|
| 1 | **Satisficing bundle** (GitHub + 400-day artifacts + README + `devcontainer.json`) | ~$0 | ~60% perceived | Zero setup, already paid for, no new vendor |
| 2 | **GitProtect Cloud Pro** | $50/mo for 40 repos (from $18/mo entry) | ~55% (source restore verified; no build) | Cheap, SOC 2, BYO storage, does test-restores |
| 3 | **Rewind** | $4/user/mo; $14/mo individual | ~50% | One-click restore, metadata, familiar |
| 4 | **Nix + Software Heritage** | $0 (engineering time) | ~45%, but *better* on dependency disappearance | Actually solves registry-deletion; intrinsic IDs |
| 5 | **`git bundle` + `restic` + cron** | ~$1–15/mo | ~35% | Trivial, no vendor, fully portable |
| 6 | **AWS Resilience Hub** (if on AWS) | $0 | ~40% at workload level | Already in the account, pass/fail reports |
| 7 | **Do nothing** | $0 | 0% | Modal behaviour; competes on inertia, not features |

**Implication for the product:** Permahub must beat a **$0–$50/month** alternative by a margin a founder will notice in one sitting. At $49/mo it beats the satisficing bundle on rigour and loses on price and effort. At $199/mo for agencies it must displace a workflow the agency already bills the client for. Neither has been tested.

---

## 6. Market sizing, rebuilt on organizations and projects

The prior model (`02-market-sizing.md`) computes `developers × annual spend per developer`. That is the wrong unit for a per-project product, and the spend-per-developer assumption ($60–$240) has **no public benchmark** — the document admits this. Rebuilt bottom-up:

### 6.1 Target organizations

| Step | Conservative | Base | Optimistic | Basis |
|---|---:|---:|---:|---|
| Professional developers worldwide | 20.8M | 36.5M | 36.5M | JetBrains (narrow) vs SlashData (broad) — as prior |
| Share in organizations of 2–50 devs | 25% | 30% | 35% | `ASSUMPTION`; small firms numerous, large firms employ most devs |
| Developers in target orgs | 5.2M | 11.0M | 12.8M | arithmetic |
| Developers per organization | 10 | 8 | 6 | `ASSUMPTION`; 2–50 devs, median skews low |
| **Organizations in population** | **520k** | **1.37M** | **2.13M** | arithmetic |
| In NA/EU/UK/AU (English-first GTM) | 50% | 55% | 60% | as prior |
| On a supported stack (Node/Python/Docker) in year 1 | 50% | 60% | 70% | as prior |
| **Serviceable organizations** | **130k** | **452k** | **895k** | arithmetic |

### 6.2 Projects per organization and recurring need

| Input | Conservative | Base | Optimistic | Note |
|---|---:|---:|---:|---|
| Projects per org | 4 | 6 | 8 | Product teams; agencies 20–40 (see below) |
| **Serviceable projects** | **520k** | **2.71M** | **7.16M** | |
| **Penetration** — % of orgs with a recurring need willing to pay | 3% | 8% | 15% | **Scenario axis, not an estimate.** No value is measured; §6.3 shows 3–100%. |
| Paying-capable orgs at those rates | 3.9k | 36k | 134k | derived; superseded by the §6.3 scenario table |

*Agency sub-segment:* ~50k agencies in NA/EU with 20+ client projects (industry-association order of magnitude, `UNKNOWN` precision). At 15% willingness to pay and $199/mo → ~7.5k agencies → ~$18M ARR. Materially smaller than the SMB pool but with a *discrete* buying trigger.

### 6.3 ACV, SAM, and where the "20×" actually comes from

| | Conservative | Base | Optimistic |
|---|---:|---:|---:|
| Plan mix | 80% Team $49 / 20% Agency $199 | 70/25/5 | 50/40/10 |
| Blended ACV | $588 | $900 | $1,344 |
| **Addressable ceiling** (every serviceable org buys) | **$76M** | **$407M** | **$1.20B** |

The ceiling is the only figure here that does not depend on a demand assumption. It is what the market is worth if **every** serviceable organization bought — which is what the prior package's SAM implicitly assumed.

**SAM as an unmeasured scenario.** At the base ceiling (452k serviceable orgs × $900 ACV):

| Penetration of serviceable orgs | 3% | 8% | 15% | 25% | 32% | 50% | 100% |
|---|---:|---:|---:|---:|---:|---:|---:|
| SAM (ARR) | $12M | $32.5M | $61M | $102M | $130M | $203M | $407M |
| Prior $650M appears overstated by | 53× | **20×** | 11× | 6.4× | **5.0×** | 3.2× | **1.6×** |

**Decomposing the overstatement — this corrects my own earlier framing.** Two effects were conflated:

1. **Unit of analysis (developer headcount → organizations): ~1.6×.** The prior $650M sits only 1.6× above the *unpenetrated* ceiling this model produces. Changing the unit alone does **not** create a 20× gap.
2. **Demand assumption: the remaining ~12×.** The 20× appears only when the prior's unpenetrated figure is compared against a SAM that assumes just 8% of organizations ever pay.

**The honest statement:** the prior ~$650M is best read as an **unpenetrated TAM mislabelled as SAM**, not as an arithmetic error. The correct comparison is with the planning TAM of **~$0.4B (range $0.08–1.2B)**, so the prior's ~$2.0B planning TAM is overstated **~5×**. The ~20× SAM gap **holds only at ≤8% penetration and falls below 5× at ≥32%**. If a compliance forcing function exists (an auditor, an insurer, a client contract), 25–50% penetration is not absurd and the market is $100–200M — still small, but not trivial.

**TAM cross-check (projects):** 2.71M serviceable projects × $120/project/year = **$325M**, consistent with the $407M org-based ceiling. Neither supports a $2.4B TAM.

### 6.4 SOM (36 months), reachable accounts

The prior model's base case (900 paying accounts at month 36) implies ~25 net new accounts/month sustained for three years by a 2–3 person team with no sales team. Benchmark reality check: that is a strong Series-A growth rate for a self-serve developer tool, not a seed-stage founder-led motion.

| | Conservative | Base | Optimistic |
|---|---:|---:|---:|
| Qualified conversations over 36 months | 1,200 | 3,000 | 6,000 |
| Conversation → paid conversion | 10% | 15% | 22% |
| **Paying accounts (month 36)** | **120** | **450** | **1,320** |
| Blended ACV | $588 | $900 | $1,344 |
| **ARR (month 36)** | **$71k** | **$405k** | **$1.77M** |
| Share of the $32.5M (8%) scenario SAM | 0.2% | 1.25% | 1.0% |

**Scenario, not forecast: ~$0.4M ARR at month 36**, versus the prior $1.0M. The funnel (3,000 conversations at 15%) is invented; the prior's 900 accounts at 22% is equally defensible and yields ~$1.8M.

**On break-even, my earlier claim was too strong.** At the package's own inputs (90% gross margin, $95 ARPA) break-even needs 386 accounts, which the base case of 450 *clears*. The shortfall appears only under recomputed inputs (82%, $80 → 503 needed). At 450 accounts the plan breaks even iff gross profit per account ≥ $73.33/month, i.e. **ARPA ≥ $89.43 at 82% GM, or GM ≥ 91.7% at $80 ARPA** — both inside the uncertainty of inputs nobody has measured. See `07` §5 for the grid.

What survives without assumptions: **cumulative burn to month 36 is ~$0.3–0.65M**, because the ramp, not the endpoint, determines cash (`RT-012`, `RT-013`).

### 6.5 Reconciliation with the pricing model

The per-project model is directionally correct but sits on a contradiction: it prices a project at $10–$12/month while competitors price **ten repositories at $10/month**. A three-project, six-person team is therefore comparing **$36/mo (Permahub)** against **$10/mo (Cloudback)** and **$4/user = $24/mo (Rewind)** for something the buyer already categorises as backup. The package's answer — "we sell evidence, not bytes" — is a positioning claim that has never been tested against an invoice.

**Do not present any of these figures as measured demand.** Every percentage in §6.2 is an assumption. The model's value is that it shows the *shape* of the business: small SAM, price-sensitive buyer, and an ending position within roughly ±15% of break-even — decided by ARPA and support cost, not by market size.

---

## 7. Buyer, budget and recurring trigger

| Question | Answer | Confidence |
|---|---|---|
| Is there a named buyer? | Yes — technical founder/CTO (2–20 devs), agency technical director | High |
| Is there a budget line? | Yes for "backup/DR" and "repository backup", at **$10–$50/mo** for small teams | High |
| Is there a budget line for *project continuity*? | **No evidence.** Must be created or carved out | — |
| Is there a recurring purchasing trigger? | **Not established.** Incident-driven purchases are one-time; compliance-driven purchases are recurring | **This is the critical unknown** |
| Candidate recurring triggers not yet researched | Client contract handover clauses; cyber-insurance recovery-testing attestations; EU CRA / procurement evidence; SOC 2 / ISO 27001 evidence requests; technical due diligence in M&A | **Highest-value next research task** |
| Price ceiling implied by adjacency | ~$50/mo for a small team before it must be justified against backup; ~$200/mo for an agency with 20+ projects | Medium |

**Strategic consequence:** the business only becomes durable if a **third party** requires the evidence — a client, an insurer, an auditor, or an acquirer. If that forcing function exists, this is a compliance subscription with real retention. If it does not, it is a one-time insurance purchase, and the package's own churn sensitivity (fails at ≥6%/month) becomes the binding constraint.

---

## 8. Threat assessment, corrected

| Threat | Likelihood (24 mo) | Impact | Correction to prior view |
|---|---|---|---|
| **GitProtect/Rewind/Cloudback add build verification** | Medium | Severe | **New and more likely than "GitHub ships it".** They already have the restore path, the customer, and the price point; adding "run the build" is an incremental feature for them and a category-killer for Permahub. |
| GitHub ships a restore drill | Medium | Severe | Unchanged |
| GitLab adds project-level recovery evidence | Medium | High | Unchanged |
| **Veeam/Rubrik move down-market self-serve** | Low | High | Prior package said "low"; with SureBackup already doing the exact job, a developer-tier SKU is a plausible product-line extension |
| **Software Heritage/Guix make dependency recovery a solved public good** | Medium | Medium | **New.** Undermines "registry removed the package" as a differentiator |
| A startup launches the same wedge | Medium | Medium | Unchanged |
| Permahub's own false PASS destroys trust | Medium | Fatal | Unchanged, and under-mitigated (`05-receipt-trust-audit.md`) |

---

## 9. Competitive conclusions

1. **"The only tool" is false.** Five products execute restore/recovery verification; three produce scheduled pass/fail reports framed as audit evidence. The claim must be withdrawn from every document (`RT-001`).
2. **The defensible claim is narrower:** rebuild-from-source with declared build and checks, portable across hosts/clouds/CI, with offline third-party-verifiable evidence. Say *that*.
3. **The strongest competitor is not GitHub — it is GitProtect plus the satisficing bundle.** Both are cheap, both already restore, neither re-runs the build.
4. **The white-space map is an artefact of axis selection.** Replace it with a capability matrix (`03-product-semantics-audit.md` §4) that shows exactly which verification level each product reaches.
5. **The prior market figure is an unpenetrated TAM labelled SAM.** The unit correction alone is ~1.6×; the ~20× gap requires a ≤8% penetration assumption and falls below 5× at ≥32%. Break-even is a knife-edge (386–604 accounts) that the base case straddles rather than misses. Pricing must still be re-derived from the substitute set, not from "one hour of senior engineer time".
6. **The missing research is a forcing function, not a feature.** Find the third party who *requires* the receipt before building the receipt.
