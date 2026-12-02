# 02 — Personas and Jobs To Be Done

**Method note:** These personas are **evidence-informed composites**, not interview subjects. Each carries an evidence grade. No quotes are invented; where a real quotation would normally appear, the cell says `NO PRIMARY QUOTE — see validation plan`. Personas must be revised after the 20 interviews in `04-validation-plan.md`.

---

## Persona A — "Maya", technical founder of a 6-person product team

| Attribute | Detail |
|---|---|
| Role | Co-founder / CTO, also on-call |
| Org | 6 people, B2B SaaS, one monolith + Postgres + a worker, deploys daily |
| Technical maturity | High; writes code, owns infra decisions |
| Current workflow | GitHub + GitHub Actions + Fly.io/Render + Sentry; secrets in provider dashboards |
| Pain | "If the database migration or the deploy breaks, I rebuild from memory. The build recipe lives in my head and in a Slack thread." |
| Existing tools | GitHub, Actions artifacts (90-day retention), provider snapshots, a Notion runbook |
| Purchase authority | Yes, up to a few hundred $/month without approval |
| Budget sensitivity | Medium; pays for tools that remove pager anxiety |
| Adoption barriers | Setup time, another dashboard, distrust of "backup" claims |
| Desired outcome | Restore a known-good release in <30 min and know it works before an incident |
| Evidence grade | **B** — GitHub/GitLab docs confirm artifacts/config are not fully covered; no direct interview |
| Trigger events | Bad migration, expired artifact during an audit, a co-founder leaving, provider outage |

### JTBD
- **J-A1 (functional):** When a release breaks production, I want to restore the last verified buildable state, so service returns without archaeology.
- **J-A2 (emotional):** When I am on call, I want to know recovery has been tested, so I am not improvising at 2 a.m.
- **J-A3 (social):** When investors or customers ask about continuity, I want to show evidence, so I look operationally credible.

**Hiring criteria:** one command in CI, no new place to store secrets, restore proven on *my* stack, price under ~$100/month for the team.
**Firing criteria:** another dashboard, another agent to install, a "permanent storage" pitch.

---

## Persona B — "Daniel", agency technical director

| Attribute | Detail |
|---|---|
| Role | Technical director at a 25-person agency |
| Org | 25 people, 30–60 active client projects, stack varies per client (Next.js, WordPress, Shopify apps) |
| Technical maturity | High; reviews code, manages contractors |
| Current workflow | GitHub org per client or folders, Vercel/Netlify, 1Password, Google Drive handover folders |
| Pain | Contractor leaves; client asks "can you rebuild the 2024 site?"; nobody knows which env vars or CMS config were used |
| Existing tools | Git, cloud provider snapshots, Drive, ad-hoc zip archives |
| Purchase authority | Yes, team tools; client-billable |
| Budget sensitivity | Low per project if billable/pass-through; high per seat |
| Adoption barriers | Per-client isolation, handover export, white-label/agency branding |
| Desired outcome | A per-client continuity package with a verified restore and an export the client can keep |
| Evidence grade | **C** — inference from agency economics and handover obligations; needs interviews |
| Trigger events | Contractor departure, client audit, ransomware scare at a peer agency |

### JTBD
- **J-B1:** When a contractor leaves mid-project, I want the project's full buildable state, so another developer can continue without them.
- **J-B2:** When a client asks for their code and delivery evidence, I want to export a verified package, so handover is a deliverable, not a scramble.
- **J-B3:** When I price a maintenance retainer, I want continuity included, so it is a reason to keep paying us.

**Hiring criteria:** per-client projects, bulk operations, export, proof of restore, predictable per-project price.
**Firing criteria:** seat-based pricing that punishes many small projects; public-by-default storage.

---

## Persona C — "Priya", AI-native senior engineer

| Attribute | Detail |
|---|---|
| Role | Staff engineer, 40-person eng org, heavy agent user |
| Org | Series A startup; 12 services; trunk-based development |
| Technical maturity | Very high; builds internal tooling |
| Current workflow | Claude Code/Cursor + GitHub + Actions + Terraform + Kubernetes; multiple long-running agent sessions |
| Pain | Agents produce large diffs fast; checkpoints are Git commits only; environment state and decisions are lost; "which prompt produced this?" |
| Existing tools | Git branches, draft PRs, agent session logs, CI |
| Purchase authority | Recommends; platform team buys |
| Budget sensitivity | Low personally; high scrutiny organizationally |
| Adoption barriers | Security review, data residency, agent permissions, auditability |
| Desired outcome | Agent-callable checkpoints and restores with a deterministic, auditable API |
| Evidence grade | **B** — adoption data is strong (JetBrains/SO 2026); the specific loss is inferred |
| Trigger events | Agent force-push or mass rewrite; failed migration generated by an agent; lost session context |

### JTBD
- **J-C1:** When an agent makes a large change, I want an automatic, verifiable checkpoint, so I can compare and revert state, not just files.
- **J-C2:** When a new agent session starts, I want machine-readable project continuity context, so it does not rediscover the build and environment from scratch.
- **J-C3:** When something breaks, I want the agent to run the restore drill and report a receipt, so I do not hand-execute a runbook.

**Hiring criteria:** CLI + MCP, JSON output, scoped tokens, deterministic errors, no human-only steps.
**Firing criteria:** UI-only flows, opaque permissions, LLM in the critical path of state.

---

## Persona D — "Tomás", open-source maintainer

| Attribute | Detail |
|---|---|
| Role | Maintainer of a library with ~2M weekly downloads; unpaid or lightly sponsored |
| Technical maturity | Very high |
| Current workflow | GitHub, GitHub Actions, npm/PyPI trusted publishing, Sigstore provenance |
| Pain | Registry removals and account compromise; release reproducibility |
| Existing tools | npm provenance, Sigstore, SLSA, lockfiles, mirrors |
| Purchase authority | No budget; can influence a foundation or sponsor |
| Budget sensitivity | Extreme |
| Desired outcome | Free, standards-compatible preservation and provenance |
| Evidence grade | **A** for the incidents and free-tooling response; **A** for no budget |
| Strategic role | Credibility and standards alignment, not revenue |

**JTBD:** "When a registry removes my package, I want an independently verifiable copy and provenance, so users can still build." → **Serve with free tier and standards compatibility (in-toto/SLSA receipts), never with a paywall.**

---

## Persona E — "Elena", platform engineer at a 300-person company

| Attribute | Detail |
|---|---|
| Role | Platform/DevOps lead; owns backup/DR and artifact registry |
| Current workflow | JFrog or Nexus for artifacts, Veeam/cloud snapshots for infra, GitLab self-managed, IaC in Terraform |
| Pain | Fragmented recovery tooling; restore drills are quarterly and manual; audit asks for evidence |
| Existing tools | Incumbents with contracts, SSO, SLAs |
| Purchase authority | Influence; procurement decides |
| Budget sensitivity | Low if it fits an existing contract; high bar for new vendors |
| Adoption barriers | SOC 2, SSO/SCIM, audit logs, data residency, support SLA |
| Desired outcome | Verified restore evidence integrated into existing pipelines and compliance reporting |
| Evidence grade | **B** — vendor docs confirm fragmentation and partial backups; buying behaviour inferred |
| Strategic role | **Year 2–3 expansion market.** Do not chase in MVP. |

**JTBD:** "When audit asks whether we can recover a release, I want automated, signed restore evidence, so compliance is continuous rather than a quarterly panic."

---

## Persona summary and prioritization

| Persona | Pain | Ability to pay | Reachability | Build cost to satisfy | Priority |
|---|---:|---:|---:|---:|---|
| A — Founder, small team | 4 | 4 | 4 | Medium | **P0** |
| B — Agency director | 5 | 4 | 4 | Medium (multi-project, export) | **P0** (design partners) |
| C — AI-native engineer | 4 | 3 (org) | 4 | Low (CLI/MCP first) | **P1** (differentiation) |
| D — OSS maintainer | 3 | 1 | 3 | Low (free tier) | **P2** (credibility) |
| E — Platform engineer | 4 | 5 | 2 | High (compliance) | **P2** (expansion, later) |

---

## Consolidated JTBD map (product-facing)

| Job ID | Statement | Personas | MVP? |
|---|---|---|---|
| J1 | Restore a known-good buildable state after a failure | A, B, E | **Yes — core** |
| J2 | Checkpoint fast-moving agent/teammate changes | A, C | **Yes — CLI/CI trigger** |
| J3 | Hand over a project so someone else can rebuild it | B | **Yes — export** |
| J4 | Preserve exact inputs when artifacts/registries expire | A, D | Partially (lockfiles + bundle) |
| J5 | Produce evidence of what was built and that it restores | A, B, E | **Yes — receipt** |
| J6 | Survive provider changes/outages | All | Yes, via provider-neutral storage |
| J7 | Permanent public hosting of a static site | Hobbyists | **No — non-goal** |

---

## Anti-personas (deliberately not served)

| Anti-persona | Why not |
|---|---|
| Web3 collector wanting permanent NFT metadata | Different product (pinning/CDN); no continuity need |
| Hobbyist wanting free forever hosting | No budget; GitHub Pages/Cloudflare Pages are free and better |
| Enterprise compliance buyer in year 1 | Requires certifications and procurement the company cannot support yet |
| Non-technical small-business website owner | Wants a website builder, not recovery infrastructure |

---

## Assumptions to test in interviews

| ID | Assumption | Test in | Kill condition |
|---|---|---|---|
| A1 | Teams can name a specific loss event in the last 12 months | Interview Q4 | Fewer than 8/20 can |
| A2 | "Verified restore" is worth ≥$50/month to a 6-person team | Pricing probe | Median WTP < $25 |
| A3 | Agencies do handover manually and hate it | Interview Q7 | They have a solved process |
| A4 | An agent-callable CLI/MCP increases adoption, not just delight | Experiment E3 | <20% of trials use it |
| A5 | Customers accept bring-your-own-bucket to gain portability | Experiment E2 | >50% abandon at storage setup |
| A6 | Restore drills can run inside customer CI (no hosted runners) | Technical spike | <70% of target stacks succeed |
