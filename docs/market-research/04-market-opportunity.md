# 04 — Market Opportunity Assessment

**Method:** score the opportunity on ten dimensions (1–5), state the evidence, then give a conditional verdict. Scores are analyst judgments, not measurements.

---

## 1. Scorecard

| Dimension | Score | Evidence / reasoning |
|---|---:|---|
| Pain intensity | 4 | Rebuild failures cost hours–days; industry defines backup as copying, not recovering |
| Frequency | 3 | Loss events are occasional per team, but anxiety and onboarding friction are continuous |
| Willingness to pay | 3 | Backup/DR budgets exist ($6–11B); project-level spend unproven; E4 tests this |
| Market size | 3 | Planning TAM ~$2.0B; SAM ~$0.65B; SOM ~$1M ARR in 3 years (base) |
| Market growth | 4 | 12–15% category growth; AI raises state volume |
| Competitive intensity | 2 (favourable) | No incumbent owns "verified project restore" for small teams |
| Differentiation potential | 4 | Executed proof + provider neutrality + agent operability are a coherent, uncommon combination |
| Technical feasibility | 4 | CLI + bundle + CI-executed drill is achievable in weeks; hosted runner fleet is not needed for MVP |
| Time to MVP | 5 | 6–10 weeks for a 2-stack vertical slice |
| Distribution feasibility | 3 | CLI/Actions/MCP reachable; crowded developer attention; content-led |
| Defensibility | 2 | Low at MVP; accumulates via recipes, receipts corpus, integrations |
| Expansion potential | 4 | Platform teams, enterprise compliance, agency white-label |

**Weighted view:** strong on feasibility and differentiation, weak on defensibility and proven willingness to pay. This is a **"build a wedge, earn the right to expand"** opportunity, not a land-grab.

---

## 2. Timing: why now, and why not earlier

**Why now**
1. Agent-generated code volume makes "last known good" a daily concern (T1).
2. CI artifacts are explicitly temporary and users are increasingly aware (T3).
3. MCP makes agent-operable infrastructure cheap to distribute (T6).
4. Provenance standards are free, so the remaining gap (executed restore proof) is clearly visible.
5. Verification can run in customer CI — no fleet, no capex — which was not true five years ago for small vendors.

**Why not earlier:** before agents, code volume was human-paced and Git commits were a sufficient checkpoint; before MCP, agent integration required bespoke plugins; before cheap object storage and CI minutes, verification was expensive.

**Why it might be too late:** GitHub/GitLab could bundle restore drills into existing CI at marginal cost. The window is the time it takes a platform team to prioritize this against a hundred other roadmap items — likely 12–24 months.

---

## 3. Where the value pools are

| Value pool | Size signal | Capturable by Permahub? |
|---|---|---|
| Artifact storage bytes | Commoditized ($0.015/GB-mo) | No — pass through |
| Artifact management seats | JFrog $150+/mo, Sonatype $7.5k/yr | Partially, as part of a bundle |
| Backup/DR software | $6–11B | Only the developer-project slice |
| Compliance evidence | Growing with CRA/SBOM | Yes, via receipts (year 2+) |
| Agency handover | Underserved, per-project pricing | **Yes, early** |
| Agent infrastructure | Fast-growing, unsettled | Yes, as a tool/integration |

**RECOMMENDATION** — Monetize the **verification cadence and evidence retention**, not bytes. Bytes have no margin and no defensibility; a weekly verified restore with 12 months of receipts is a subscription with real switching cost.

---

## 4. Segment attractiveness matrix

| Segment | Pain | Pay | Reach | Competition | Fit | Priority |
|---|---:|---:|---:|---:|---:|---|
| Agencies (5–50 people) | 5 | 4 | 4 | Low | 5 | **1** |
| Small product teams (2–20) | 4 | 4 | 4 | Low-medium | 4 | **2** |
| AI-native solo/small | 4 | 2 | 5 | Low | 4 | 3 (adoption) |
| OSS maintainers | 3 | 1 | 3 | Free tools | 3 | 4 (credibility) |
| Platform teams (100+) | 4 | 5 | 2 | High | 2 | 5 (later) |
| Regulated enterprises | 3 | 5 | 1 | Very high | 1 | 6 (not now) |

---

## 5. Structural gap analysis

| Question | Current answer in the market | Gap |
|---|---|---|
| What was built? | Artifact registry + provenance | Covered |
| From what source? | Git commit + SLSA source track | Partially covered |
| With what environment/dependencies? | README, lockfiles, Dockerfile — unverified | **Gap** |
| Can it be rebuilt today? | Unknown until someone tries | **Gap** |
| Can you prove it to a third party? | No standard receipt | **Gap** |
| Can you restore if the provider disappears? | Only if you kept a portable copy | **Gap** |

**INFERENCE** — Four of six questions are unanswered by the current toolchain. A product that answers them with one command and one receipt has a clear reason to exist.

---

## 6. Opportunity risks (ranked by expected damage)

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Low willingness to pay for "insurance" | High | Fatal | Sell evidence/receipts as customer-facing value; price low; prove ROI in hours saved |
| Platform bundling (GitHub/GitLab) | Medium | High | Integrate first; own cross-provider and agency handover where platforms won't go |
| Verification complexity across stacks | High | High | Narrow to 2 stacks; community recipes; explicit support matrix |
| Churn after incident-driven purchase | High | High | Recurring schedule + drift alerts + monthly evidence report |
| Trust barrier for a small vendor | Medium | Medium | Open verifier, customer-signed receipts, published methodology, no overclaiming |
| Storage/provider dependency shifts | Medium | Medium | Provider-neutral bundle format; hash anchoring optional |
| Regulatory change makes enterprise the only buyer | Low | Medium | Keep receipts standards-compatible for later enterprise sale |

---

## 7. Verdict

**RECOMMENDATION (provisional, pending E1–E4):** **PURSUE**, as a focused continuity product for agencies and small teams, with agent operability as a differentiator and standards-compatible receipts as the bridge to enterprise later.

**Conditions that must hold:**
1. ≥40% of interviewed teams report a concrete rebuild/restore failure in 12 months (E1).
2. ≥4 of 8 concierge restores convert to paid (E2).
3. Median willingness to pay ≥$50/month for a small team (E4).
4. A 2-stack vertical slice reaches a passing receipt in <15 minutes unaided (E3).

**If conditions 1–3 fail:** the opportunity is a feature inside someone else's platform, and the recommendation becomes to license the verification engine or pivot to the agent-checkpoint thesis (P3) with a much smaller scope.

**If condition 4 fails:** the business can still exist as a high-touch agency service, but not as venture-scale software.
