# 04 — Validation Plan

**Purpose:** Kill or confirm the strategic thesis before significant engineering. The thesis under test: *small teams and agencies will pay for verified, provider-neutral software continuity (snapshot + restore drill + receipt), and will adopt it through CLI/CI/agent surfaces.*

**Budget assumption:** 6 weeks, 1 founder + 1 engineer, ≤$3,000 cash. Every experiment has a kill threshold and a pre-committed decision.

---

## 1. Research design

| Element | Plan |
|---|---|
| Population | Technical founders/CTOs of 2–20 person product teams; agency technical directors; AI-heavy senior engineers |
| Sample | 20 interviews (12 small teams, 5 agencies, 3 AI-native engineers), recruited from founder networks, agency directories, developer communities |
| Method | 30-minute semi-structured interview, recorded with consent, thematic coding |
| Incentive | $50 credit or donation; no product demo before the last 5 minutes |
| Bias controls | Ask about past behaviour, not future intent; never describe the solution before the loss questions; two coders on the first 8 transcripts |
| Artifact | Interview notes, coded themes, evidence table (claim → quote → segment) |
| Ethics | No recording without consent; no customer code or secrets collected; anonymize in all outputs |

**Explicit non-goal:** this plan does not claim statistical validity. n=20 supports directional decisions, not market sizing.

---

## 2. Interview guide (past-behaviour first)

**Warm-up**
1. What does your team ship, and how often?
2. Walk me through your stack and where it runs.

**Loss and recovery (core)**
3. In the last 12 months, when did a project become hard to rebuild or restore? What happened?
4. What did you do first? How long until you were confident again?
5. What was the cost — hours, money, client impact, reputation?
6. Who else was involved? Who decided what to do?
7. What exists today that would let a new person rebuild the project without asking you? (Ask to see it.)
8. When did you last test a restore? What did the test consist of?

**Agents (if applicable)**
9. How much code do agents write for you? What happens to work between sessions?
10. Have you ever lost agent work or had an agent change too much at once? What did you do?

**Current spend**
11. What do you pay today for backup/artifacts/registries/CI? Who approves it?
12. What would have to be true for you to add a new tool in this area?

**Concept test (last 5 minutes, after loss discussion)**
13. [Show one-paragraph concept + mock receipt.] What is this, in your words? Who is it for?
14. What would you expect it to cost? What would make it not worth it?
15. What would make you distrust a "verified restore" claim from a small vendor?

**Close**
16. Who else should I talk to? May I follow up when we have a prototype?

**Disqualifying signals to record:** no loss event in 12 months; no authority to adopt tools; already-solved process with evidence; stack outside supported set.

---

## 3. Experiments

### E1 — Problem interview study (weeks 1–2)
- **Hypothesis:** ≥8/20 teams can describe a concrete rebuild/restore failure in the last 12 months with material cost.
- **Method:** interviews above; coded transcripts.
- **Success:** ≥40% with a concrete event + ≥3 mention paying to avoid it. **Failure:** <25% with an event.
- **Decision:** proceed to E2; if failure, re-test the agent-context problem (E5) before writing more code.
- **Cost:** $1,000 incentives + 20 hours.

### E2 — Concierge restore (weeks 2–4)
- **Hypothesis:** teams will pay for a *done-for-you* verified restore of one real project.
- **Method:** manually snapshot and restore 8 projects (4 teams, 4 agencies) using scripts; deliver a signed receipt and a report; charge $250–$500.
- **Success:** ≥4 paid engagements and ≥2 request a recurring schedule. **Failure:** <2 paid.
- **Decision:** paid recurring demand → build the product; no demand → stop.
- **Cost:** 30 engineering hours, minimal infra.

### E3 — CLI vertical slice (weeks 3–6)
- **Hypothesis:** a user can reach a passing restore receipt in <15 minutes unaided on a supported stack.
- **Method:** ship `permahub snapshot` + `permahub verify` for Node/Bun + Postgres and Python + Postgres; 10 observed trials, no hand-holding; measure time-to-first-receipt, failures, support requests.
- **Success:** ≥7/10 pass unaided, median <15 min, zero critical integrity bugs. **Failure:** ≥3 require manual intervention.
- **Decision:** self-serve viability; otherwise remain concierge/high-touch.
- **Cost:** 1 engineer × 4 weeks.

### E4 — Pricing probe (week 4)
- **Hypothesis:** willingness to pay ≥$50/month for a 6-person team, ≥$200/month for an agency with 20 projects.
- **Method:** Van Westendorp-style questions inside E1/E2 plus a real checkout page for the concierge offer at three price points.
- **Success:** median acceptable price ≥ target and ≥3 prepay. **Failure:** median <50% of target.
- **Decision:** adjust packaging (per-project vs per-seat) before building billing.
- **Cost:** $200 (page + ads), 8 hours.

### E5 — Agent-context test (weeks 4–6)
- **Hypothesis:** AI-heavy developers will use an MCP/CLI checkpoint tool at least weekly, and it changes their recovery behaviour.
- **Method:** MCP server + `snapshot` tool; 10 AI-heavy users; instrument usage; interview after 2 weeks.
- **Success:** ≥4 use it ≥3×/week unprompted and ≥2 report a recovery they would not otherwise have had. **Failure:** <2 weekly users.
- **Decision:** agent surface stays a feature; do not reposition the company around agents yet.
- **Cost:** 20 hours, no cash.

### E6 — Willingness to switch storage (week 5)
- **Hypothesis:** bring-your-own-bucket is acceptable if it buys portability.
- **Method:** two onboarding variants (managed default vs BYO), measure completion and drop-off.
- **Success:** BYO completion ≥60% of managed. **Failure:** <30%.
- **Decision:** if BYO fails, offer managed storage with an export path and defer portability claims.

### E7 — Handover export (weeks 5–6, agencies only)
- **Hypothesis:** agencies will use and pay for a client-handover package.
- **Method:** 3 agencies, 3 real handovers; measure time saved and whether the client accepts the package.
- **Success:** ≥2 handovers accepted by the client and ≥30% time saved. **Failure:** clients reject or no time saved.

---

## 4. Decision gates

| Gate | Evidence required | If failed |
|---|---|---|
| G1 Problem real | E1 success | Re-run E1 with AI-native segment only; consider narrower "agent checkpoint" thesis |
| G2 Willing to pay | E2 success and E4 median ≥ target | Change packaging or ICP; do not build billing |
| G3 Self-serve viable | E3 success | Keep high-touch concierge; narrow to agencies |
| G4 Agent surface matters | E5 success | Ship CLI only; drop MCP from MVP |
| G5 Portability accepted | E6 success | Managed storage + export; soften provider-neutral claims |

**Pre-commitment:** if G1 and G2 both fail, the recommendation is to stop the continuity thesis and re-run discovery, not to build the product and look for a market.

---

## 5. Instrumentation for experiments

| Metric | Definition | Source |
|---|---|---|
| Time to first receipt | Median seconds from `snapshot` start to first PASS receipt | CLI telemetry (opt-in) |
| Verification pass rate | PASS receipts / total receipts, by stack | Control plane |
| Time to restore | Median seconds from `restore` start to smoke-check pass | CLI + receipt |
| Weekly active projects | Projects with ≥1 snapshot or verify in 7 days | Control plane |
| Agent usage share | Snapshot/verify calls originating from MCP/CI vs human CLI | Auth token metadata |
| Support tickets per 10 trials | Count of human interventions | Support log |
| Willingness to pay | Median acceptable monthly price | Interview + checkout |

No telemetry is collected without explicit opt-in; no source code, file names, secrets or repository contents leave the customer environment in telemetry.

---

## 6. What this plan cannot establish

- Market size (requires a model + paid conversion data, not 20 interviews).
- Enterprise readiness (requires security review and certifications).
- Long-term retention (requires ≥90 days of cohort data; the plan ends at week 6 and must hand off to a metrics program in `docs/validation/METRICS-FRAMEWORK.md`).
- Whether "verified" can become a trusted brand (requires third-party engagement).

---

## 7. Timeline

| Week | Activity | Output |
|---|---|---|
| 1 | Recruit, interview 8 | Coded themes, loss event rate |
| 2 | Interview 12, build concierge scripts | E1 result; first manual restores |
| 3 | Concierge restores, CLI slice start | E2 result; vertical slice alpha |
| 4 | Trials, pricing probe | E3/E4 results |
| 5 | Agent test, BYO test, agency handovers | E5/E6/E7 results |
| 6 | Synthesis, decision memo | Go/no-go against G1–G5 |

**Owner:** founder (interviews, pricing, decisions), engineer (slice, concierge automation, instrumentation).
