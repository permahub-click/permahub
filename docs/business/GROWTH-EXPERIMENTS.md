# Growth Experiments

Ten experiments, each with a hypothesis, a metric, a threshold, cost, and a decision. Ordered by expected learning per week.

---

## X1 — "Restore drill" content series

| Field | Detail |
|---|---|
| Hypothesis | Publishing reproducible restore drills on real OSS projects attracts ICP developers and demonstrates the problem |
| Audience | Small-team devs, agency tech leads |
| Method | 4 posts in 4 weeks; each ends with a CLI command and a receipt; measure visits → CLI installs → receipts |
| Metric | Install-to-receipt conversion; assisted signups |
| Success | ≥8% of referred visitors run a snapshot; ≥30 signups |
| Failure | <2% run a snapshot |
| Cost | 24 hours writing, $0 |
| Duration | 4 weeks |
| Decision | Double down on drills if success; switch to incident post-mortems if not |

## X2 — GitHub Action listing

| Field | Detail |
|---|---|
| Hypothesis | Marketplace placement drives qualified installs with low CAC |
| Method | Publish Action, optimize README, add a 2-minute setup video, track installs → receipts |
| Metric | Installs/week; install → first receipt |
| Success | ≥50 installs/week by week 4; ≥35% reach a receipt |
| Failure | <10 installs/week |
| Cost | 16 hours |
| Decision | If installs but no receipts, fix onboarding, not channel |

## X3 — Agency handover offer

| Field | Detail |
|---|---|
| Hypothesis | Agencies will pay for a client handover package and refer peers |
| Method | 10 agency calls; free handover of one real project; offer $199 plan; ask for 2 referrals |
| Metric | Calls → paid; referrals |
| Success | ≥3 paid, ≥4 referrals |
| Failure | ≤1 paid |
| Cost | 20 hours |
| Decision | Build white-label only if ≥3 paid |

## X4 — Free-tier limit test

| Field | Detail |
|---|---|
| Hypothesis | Limiting *schedule/history* (not verification) converts better than limiting projects alone |
| Method | Two free tiers: A (1 project, manual), B (2 projects, manual, no history) |
| Metric | Trial → paid at 30 days |
| Success | B ≥ A + 3 pts |
| Failure | No difference |
| Cost | 8 hours + analytics |
| Decision | Adopt the better limit; never remove core verification |

## X5 — Public receipt sharing

| Field | Detail |
|---|---|
| Hypothesis | A shareable, verifiable receipt creates a viral loop with clients/auditors |
| Method | Add "Share receipt" (opt-in); track views → signups |
| Metric | Shares per 100 receipts; view → signup |
| Success | ≥10% of receipts shared; ≥5% of viewers sign up |
| Failure | <2% shared |
| Cost | 20 hours |
| Decision | Keep if loop works; otherwise deprioritize |

## X6 — MCP/agent distribution

| Field | Detail |
|---|---|
| Hypothesis | Agent users adopt checkpoint/verify tools and pull their teams in |
| Method | List MCP server; publish 3 agent recipes; track tool calls → workspace creation |
| Metric | Weekly active agent workspaces; team conversion |
| Success | ≥15 workspaces with agent-originated snapshots; ≥20% convert to paid team |
| Failure | <5 workspaces |
| Cost | 24 hours |
| Decision | Agent remains a feature; do not reposition company |

## X7 — Pricing page test

| Field | Detail |
|---|---|
| Hypothesis | $49 converts better than $29 or $79 for the Team plan |
| Method | 3-way test on paid traffic (not free users); measure checkout starts and completed |
| Metric | Checkout completion; revenue per visitor |
| Success | $49 within 10% of best revenue/visitor and higher completion than $79 |
| Failure | $29 dominates on revenue/visitor |
| Cost | $500 ads |
| Decision | Set price from revenue/visitor, not conversion alone |

## X8 — "Incident" webinar / live drill

| Field | Detail |
|---|---|
| Hypothesis | Watching a real restore (including a failure) converts better than a demo |
| Method | 45-min live session: restore a broken project; Q&A; recording |
| Metric | Attendance → trial → paid |
| Success | ≥40% of attendees start a trial; ≥10% paid |
| Failure | <15% trial |
| Cost | 10 hours + $200 promotion |
| Decision | Repeat quarterly if it works |

## X9 — Referral program

| Field | Detail |
|---|---|
| Hypothesis | Agencies and founders refer peers for a month free |
| Method | Unique links; 1 month credit both sides |
| Metric | Referral share of new accounts |
| Success | ≥15% of new accounts referred by month 6 |
| Failure | <5% |
| Cost | Revenue credit |
| Decision | Keep only if referred cohorts retain better |

## X10 — Open verifier as lead magnet

| Field | Detail |
|---|---|
| Hypothesis | Auditors and clients who verify receipts become champions inside accounts |
| Method | Publish verifier CLI + browser verifier; track verifications of shared receipts |
| Metric | External verifications per shared receipt |
| Success | ≥30% of shared receipts verified externally |
| Failure | <5% |
| Cost | 20 hours |
| Decision | Invest in standards/partnerships if external verification is common |

---

## Prioritization

| Experiment | Learning | Cost | Priority |
|---|---:|---:|---|
| X2 Marketplace | High | Low | 1 |
| X1 Content | High | Medium | 2 |
| X3 Agencies | High | Medium | 3 |
| X7 Pricing | High | Low | 4 |
| X4 Free tier | Medium | Low | 5 |
| X5 Receipt sharing | Medium | Medium | 6 |
| X6 MCP | Medium | Medium | 7 |
| X10 Verifier | Medium | Medium | 8 |
| X8 Webinar | Low-medium | Medium | 9 |
| X9 Referral | Low initially | Low | 10 |

---

## Rules

1. One primary metric per experiment; no vanity metrics.
2. Pre-register the threshold before launching.
3. Stop early on clear failure; do not "give it more time" without a new hypothesis.
4. Report results even when negative; store them in this file's appendix.
5. No experiment may compromise security or customer data to move a metric.
