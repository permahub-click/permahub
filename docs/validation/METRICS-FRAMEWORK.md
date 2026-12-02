# Metrics Framework

Metrics exist to answer one question: **are customers getting verified recovery, and does that make them stay and pay?** Everything else is diagnostic.

---

## 1. North Star Metric

**Candidate metrics considered:**

| Candidate | Why rejected / chosen |
|---|---|
| Signups | Vanity; no value delivered |
| Snapshots created | Activity, not value; snapshots can be useless |
| Receipts issued | Better, but a FAIL receipt is still work done |
| **Projects with a passing verified restore in the last 30 days** | **CHOSEN** — directly measures delivered, current recoverability |
| Restores performed | Rare by nature; low volume, lagging |
| Revenue | Outcome, not customer value; can be gamed by pricing |

**North Star:** `Verified Projects (30d)` — distinct projects with at least one `result=pass` receipt in the trailing 30 days.

**Why it is hard to game:** a PASS requires a real restore, a build, and all declared checks; the receipt is signed and linked to a snapshot. Creating empty projects or fake receipts does not increase it without actually running verification.

**Guardrail metrics:** verification pass rate (avoid "pass by weakening checks"), secret incidents (must be 0), receipt verification failures (must be 0).

---

## 2. Acquisition

| Metric | Definition | Formula | Source | Frequency | Target (12 mo) | Gaming risk |
|---|---|---|---|---|---|---|
| Qualified signups | New workspaces with ≥1 project created | count | DB | Weekly | 1,500 | Empty workspaces inflate |
| Install → signup | CLI installs that create a workspace | signups / unique installs | CLI telemetry (opt-in) | Weekly | ≥25% | Opt-in bias |
| Channel mix | Signups by first-touch source | share | Attribution | Monthly | 70% organic | Last-click bias |
| CAC | Spend / new paying accounts | $ | Finance | Monthly | <$120 | Excludes founder time |

---

## 3. Activation

| Metric | Definition | Target | Gaming risk |
|---|---|---|---|
| Time to first receipt | Median minutes from first command to first PASS/FAIL receipt | <15 min | Excludes setup failures |
| First-receipt rate | Workspaces with ≥1 receipt within 24 h | ≥50% | Trivial FAIL receipts |
| Activation | Workspace with ≥1 PASS and schedule enabled within 7 days | ≥40% | Enabling schedule without running |
| Setup abandonment | Init started but no snapshot | <30% | — |

**Activation definition is deliberately strict:** PASS + schedule, because a one-off PASS does not create continuity.

---

## 4. Engagement

| Metric | Definition | Target | Notes |
|---|---|---|---|
| Monthly verification coverage | Active projects with ≥1 verification in 30 days / active projects | ≥70% | Core habit |
| Verifications per project/month | Mean | 4–6 | Weekly cadence |
| CI-triggered share | Verifications triggered by CI/agent / total | ≥50% | Automation health |
| Drift reviews | Projects with drift viewed before re-snapshot | ≥30% | Leading indicator |
| Receipt shares | Shared receipts / receipts | ≥10% | Advocacy |

---

## 5. Retention

| Metric | Definition | Target | Gaming risk |
|---|---|---|---|
| Logo retention (monthly) | 1 − churned accounts / start accounts | ≥98.5% | Small denominators |
| Net revenue retention | (start + expansion − contraction − churn) / start | ≥105% (12 mo) | Price increases |
| Week-4 verification | Activated workspaces still verifying at week 4 | ≥60% | — |
| Reactivation | Churned accounts returning within 90 days | ≥5% | — |
| Schedule persistence | Projects with schedule enabled after 90 days | ≥70% | — |

**Churn definition:** no payment for 30 days after a failed payment, or explicit cancellation. Voluntary pauses count as churn at 60 days.

---

## 6. Revenue

| Metric | Definition | Target |
|---|---|---|
| MRR / ARR | Recurring revenue | $8K / $96K by month 12 |
| ARPA | MRR / paying accounts | $95 |
| Expansion rate | Expansion MRR / start MRR | ≥2%/month |
| Gross margin | (Revenue − COGS) / revenue | ≥85% |
| Payback | CAC / (ARPA × GM) | <3 months |
| Concentration | Top 3 accounts / MRR | <25% |

---

## 7. Reliability and recovery

| Metric | Definition | Target | Alert |
|---|---|---|---|
| Control-plane availability | Successful requests / total (5xx excluded from SLO calc? no — included) | 99.9% | <99.5% weekly |
| Receipt write success | Receipts persisted / runs completed | 99.99% | Any failure |
| Snapshot success rate | Complete snapshots / attempts | ≥97% | <95% |
| Verification success rate | PASS / completed (excluding induced failures) | ≥85% | <70% (indicates product/stack problem) |
| Restore success rate | Successful restores / attempts | ≥99% | Any integrity failure |
| Time to restore | Median minutes from command to success | <10 min | >30 min |
| Export restore rate | Exports that restore on a clean machine / tested | 100% | Any failure |

**Important:** a high verification success rate can mean the checks are too weak. Pair with "checks per project" and spot audits.

---

## 8. Security

| Metric | Definition | Target | Reporting |
|---|---|---|---|
| Secret incidents | Snapshots containing a secret | 0 | Immediate disclosure |
| Cross-tenant access findings | Confirmed unauthorized access | 0 | Incident |
| Receipt verification failures | Valid receipts rejected / total verified | 0 | P0 bug |
| Key rotations | Rotations completed on schedule | 100% | Quarterly |
| Vulnerability SLA | Critical patched ≤7 days, high ≤30 | 100% | Monthly |
| Pen-test criticals open | Count | 0 at GA | Gate |

---

## 9. Cost metrics

| Metric | Definition | Target |
|---|---|---|
| Cost per verification (CI mode) | Variable cost / verification | <$0.01 |
| Cost per verification (hosted) | Variable cost / verification | <$0.50 |
| Storage cost per project | Monthly storage cost / project | <$0.10 |
| Support cost per account | Support hours × rate / accounts | <$2/month |
| Gross margin per plan | (ARPA − COGS) / ARPA | ≥85% |

---

## 10. Metric governance

| Rule | Detail |
|---|---|
| Single definition | Each metric has one owner and one SQL definition in the metrics repo |
| No metric without a decision | If nobody would act on it, do not track it |
| Guardrails | North Star cannot be reported without pass rate + secret incidents |
| Privacy | No per-customer content metrics; aggregate only; opt-in telemetry |
| Review cadence | Weekly ops review (reliability), monthly business review (growth, margin) |
| Anti-gaming review | Quarterly: for each target, ask "how could this be gamed?" and add a guardrail |

---

## 11. Dashboards

1. **Continuity dashboard:** verified projects (30d), pass rate, coverage, time-to-first-receipt.
2. **Reliability dashboard:** availability, run failures by category, restore success, integrity failures.
3. **Business dashboard:** MRR, ARPA, churn, NRR, CAC, margin.
4. **Security dashboard:** secret blocks, cross-tenant tests, vuln SLA, key age.

---

## 12. What we will not measure

- Lines of code, commits, "AI usage" as a vanity metric.
- Page views without conversion.
- Number of snapshots without verification.
- Support tickets closed without resolution time.
- "Permanent bytes stored" — irrelevant to the new strategy.
