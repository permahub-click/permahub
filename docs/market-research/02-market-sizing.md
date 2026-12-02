# 02 — Market Sizing (TAM / SAM / SOM)

**Standard:** every number is either sourced, derived from a stated assumption, or labelled as an estimate. No figure is presented as measured demand. Confidence is stated per line. Currency: USD, 2026.

---

## 1. Market definition (what is being sized)

**Software continuity and recovery assurance**: recurring spend by software-producing organizations on capturing a project's buildable state, verifying that it restores, and retaining evidence of both.

**In scope:** project snapshots, restore verification, continuity evidence, provider-neutral storage of bundles, agent/CI integration.
**Out of scope (excluded from TAM to avoid inflation):** general enterprise backup of servers/endpoints, cloud infrastructure DR, observability, vulnerability scanning, container registries sold as infrastructure, digital preservation of cultural records.

---

## 2. Population inputs

| Input | Value | Source | Confidence |
|---|---|---|---|
| Active developers worldwide | 48.4M (Q3 2025) | SlashData | Medium-high |
| Professional developers | 36.5M (2025) | SlashData, as summarized by Eltexsoft | Medium |
| Professional developers (alternative) | ~20.8M (2025) | JetBrains Developer Ecosystem, as summarized by Eltexsoft | Medium — narrower definition |
| GitHub accounts | 180M+ | GitHub Octoverse 2025 | High (vendor-reported) |
| GitHub repositories | 630M | GitHub Octoverse 2025 | High (vendor-reported) |
| Small teams (2–50 devs) share of professional devs | 30% (ASSUMPTION) | Derived: most companies are small, but large firms employ most developers | Low |

**Why two developer counts:** 36.5M and 20.8M measure different things (all professionals vs. full-time professional developers in JetBrains' panel). Using the larger figure for TAM and the smaller for SOM keeps the model honest at both ends.

---

## 3. TAM — bottom-up

**Formula:** `TAM = addressable professional developers × annual continuity spend per developer`

| Step | Conservative | Base | Optimistic | Rationale |
|---|---:|---:|---:|---|
| Professional developers | 20.8M | 36.5M | 36.5M | JetBrains vs SlashData definitions |
| Share in orgs that deploy production software | 45% | 55% | 65% | Excludes students, internal-only, non-deploying roles |
| Addressable developers | 9.36M | 20.1M | 23.7M | |
| Annual spend per developer at full penetration | $60 | $120 | $240 | $5 / $10 / $20 per month; continuity is a small line item |
| **TAM (annual)** | **$0.56B** | **$2.41B** | **$5.69B** | |

**Rounded base TAM: ~$2.4B/year (2026).** Confidence: **LOW–MEDIUM**, dominated by the spend-per-developer assumption, which has no public benchmark. It is a *pricing hypothesis*, not a measured market.

---

## 4. TAM — top-down cross-check

| Component | 2025 published size | Relevant share | Contribution | Source / note |
|---|---:|---:|---:|---|
| Artifact repository software | $1.43B | 40% (continuity-adjacent) | $0.57B | FMI |
| Repository management software | $0.86B | 50% | $0.43B | Research&Markets (narrow) |
| Backup & DR software | $6.24–10.63B | 6–8% (developer project slice) | $0.50B | MRI / Mordor midpoint $8.4B |
| Supply-chain security platforms | $1.76–5.53B | 6–8% (evidence slice) | $0.29B | Emergen / Mordor midpoint $3.6B |
| **Total (avoiding double count)** | | | **$1.4–2.1B** | |

**Reconciliation:** bottom-up base $2.4B vs top-down $1.4–2.1B. The bottom-up figure is higher because it prices a *new* line item rather than reallocating existing budgets. **Use $2.0B as the planning TAM**, with the range $0.6–5.7B disclosed.

**Do not** add decentralized storage, CDN, or enterprise DR markets to this number. That is how vendors inflate TAM to $50B and lose credibility.

---

## 5. SAM — serviceable addressable market

**Constraints applied:** English-speaking + EU markets; self-serve buyers (2–50 person product teams, agencies, AI-heavy professionals); supported stacks (Node/Bun, Python, Postgres, Docker) in year 1; no enterprise procurement.

| Step | Base | Rationale |
|---|---:|---|
| Professional developers | 36.5M | SlashData |
| In target company sizes (2–50 devs) | 30% → 11.0M | ASSUMPTION; small firms are numerous but employ a minority of devs |
| In NA/EU/UK/AU (English-first GTM) | 55% → 6.0M | ASSUMPTION based on developer distribution |
| Using a supported stack in year 1 | 60% → 3.6M | Node/Python/Postgres/Docker coverage |
| **SAM developers** | **3.6M** | |
| Annual spend per developer | $180 | $15/dev/month team plan |
| **SAM (annual)** | **~$650M** | |

**SAM ≈ $0.65B/year.** Confidence: **LOW–MEDIUM**. Sensitive to the 30% small-company share; a 20% share yields $0.43B, a 40% share yields $0.87B.

---

## 6. SOM — obtainable in 36 months

Assumptions: founder-led GTM, no enterprise sales team; blended ARPA derived from the plan mix in `docs/business/PRICING-STRATEGY.md` (base ≈ $95/mo); logo targets from developer-tool benchmarks for seed-stage companies (`ASSUMPTION`, not a citation).

| Scenario | Paying accounts (month 36) | Blended ARPA/month | ARR | Share of SAM |
|---|---:|---:|---:|---:|
| Conservative | 350 | $85 | **$357K** | 0.05% |
| Base | 900 | $95 | **$1.03M** | 0.16% |
| Optimistic | 2,000 | $120 | **$2.88M** | 0.44% |

**ARPA derivation (base):** 70% Team ($49) + 25% Agency ($199) + 5% add-ons ≈ $95/month. This figure is used consistently in `docs/business/UNIT-ECONOMICS.md`.

**Planning case: ~$1.0M ARR at month 36.** That is a viable seed-stage business but **not** a venture-scale market on its own. A larger outcome requires the agency and enterprise expansion path (higher ARPA, more projects per account) or a broader product scope. This is stated plainly because inflating ARPA would mislead every downstream financial decision.

---

## 7. Three-year projection

| Metric | 2026 | 2027 | 2028 | 2029 |
|---|---:|---:|---:|---:|
| TAM (base) | $2.4B | $2.7B | $3.1B | $3.5B |
| SAM (base) | $0.65B | $0.75B | $0.86B | $0.99B |
| SOM (base ARR) | — | $0.15M | $0.55M | $1.03M |
| Growth assumption | — | 12–13% | 13–15% | 13–15% |

Growth rate rationale: artifact repository forecasts cluster at 12–15% CAGR (FMI 12.4%, TBRC 15.1%); backup/DR software at 8–10% (Mordor 9.67%, MRI 7.8%); supply-chain security at 12.8–22%. Continuity sits between backup and artifact management, so 12–15% is defensible. **Confidence: LOW.**

---

## 8. Sensitivity

| Variable | Base | Downside | Upside | ARR impact (base year 3) |
|---|---:|---:|---:|---:|
| ARPA/month | $95 | $70 | $160 | $0.76M – $1.73M |
| Accounts | 900 | 400 | 2,000 | $0.46M – $2.28M |
| Annual logo churn | 15% | 30% | 8% | Compounds; 30% churn makes the base case unreachable |
| Verification cost per project/month | $1.50 | $5.00 | $0.50 | Gross margin 55% – 90% |

The single most dangerous variable is **churn**: a product bought after an incident and never used again will churn at 30%+ and destroy the model. This is why the *recurring verification schedule* (not the one-time backup) is the core value proposition.

---

## 9. What would change the estimate

1. A credible public benchmark for "spend on software recovery per developer" (would replace the weakest assumption).
2. Paid conversion data from E2/E4 (would replace pricing hypotheses with observed ARPA).
3. Evidence that enterprises will buy project-level continuity through platform teams (would raise SAM substantially, but requires certifications).
4. Platform bundling: if GitHub ships verified restore for free, SAM collapses to a niche.

---

## 10. Sizing verdict

**RECOMMENDATION** — The opportunity is **real but not large enough to justify a "permanent storage infrastructure" company**. It justifies a focused, capital-efficient continuity product with a credible path to $2M ARR in three years and expansion into platform/enterprise budgets. If the team's ambition requires a $1B+ outcome, this market alone will not supply it; the company must either expand into the broader recovery/evidence platform or choose a different thesis. This is stated plainly because the alternative — inflating TAM with unrelated categories — would mislead every downstream decision.
