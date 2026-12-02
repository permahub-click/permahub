# Unit Economics

All figures are models, not observations. Inputs are labelled; outputs are arithmetic. Recalculate after the first 20 paying accounts.

---

## 1. Core assumptions

| Input | Value | Basis |
|---|---:|---|
| Blended ARPA | $95/mo | 70% Team ($49), 25% Agency ($199), 5% add-ons |
| Gross margin | 88% | See cost model; payment + support are main costs |
| Monthly logo churn | 1.5% | Target; backup products churn higher without recurring use |
| CAC (self-serve) | $120 | Content + marketplace + trial support |
| CAC (agency, sales-assisted) | $450 | Founder time + onboarding |
| Trial → paid | 8% | Developer-tool benchmark (ASSUMPTION) |
| Expansion | +12%/yr | Projects and retention add-ons |

---

## 2. Per-account economics

| Metric | Team | Agency |
|---|---:|---:|
| ARPA/month | $49 | $199 |
| Gross margin | 91% | 91% |
| Gross profit/month | $44.59 | $181.09 |
| CAC | $120 | $450 |
| Payback (months) | 2.7 | 2.5 |
| Expected lifetime (at 1.5% churn) | 66 months | 66 months |
| LTV (gross profit) | $2,943 | $11,952 |
| LTV:CAC | 24.5× | 26.6× |

**These ratios are unrealistically good** and reveal that the churn assumption is the model's weak point. At 4% monthly churn (a realistic rate for tools bought after an incident), lifetime is 25 months and LTV:CAC falls to 9.3× (Team) and 10× (Agency) — still healthy, but the business becomes much more sensitive to retention.

---

## 3. Churn sensitivity

| Monthly logo churn | Avg lifetime | Team LTV | LTV:CAC | Requires |
|---:|---:|---:|---:|---|
| 1.0% | 100 mo | $4,459 | 37× | Strong recurring habit |
| 1.5% | 66 mo | $2,943 | 24× | Weekly schedule + alerts |
| 2.5% | 40 mo | $1,784 | 15× | Evidence reports |
| 4.0% | 25 mo | $1,115 | 9× | Still viable |
| 6.0% | 16.7 mo | $745 | 6× | Marginal |
| 10.0% | 10 mo | $446 | 3.7× | Broken |

**Conclusion:** the business is viable at ≤4% monthly churn and fails at ≥6%. Retention is the only metric that matters in year 1 after activation.

---

## 4. Cohort model (base case)

| Month | New accounts | Active | MRR | Churned |
|---|---:|---:|---:|---:|
| 1 | 5 | 5 | $475 | 0 |
| 3 | 10 | 27 | $2,565 | 1 |
| 6 | 20 | 70 | $6,650 | 3 |
| 9 | 30 | 130 | $12,350 | 6 |
| 12 | 40 | 205 | $19,475 | 10 |
| 18 | 60 | 390 | $37,050 | 20 |
| 24 | 80 | 600 | $57,000 | 30 |
| 36 | 100 | 900 | $85,500 | 45 |

Assumes new = gross adds, churn 1.5%/month, ARPA $95. Month-36 ARR ≈ $1.03M, consistent with the base SOM in `docs/market-research/02-market-sizing.md`. A higher mix of agency accounts (or more projects per account) raises ARPA and pushes the outcome toward the $2.9M optimistic case.

---

## 5. Contribution margin waterfall (month 12, 205 accounts)

| Line | Amount |
|---|---:|
| MRR | $19,475 |
| Payment fees (5%) | −$974 |
| Infrastructure | −$400 |
| Support (0.1 ticket/project/mo × 5 × ~800 projects) | −$400 |
| **Gross profit** | **$17,701 (91%)** |
| CAC amortized (new adds × $120 / 12) | −$4,000 |
| Tooling/ops | −$500 |
| **Contribution** | **$13,201** |

Fixed team costs (~$33K/mo) are not covered at month 12; break-even requires ~$36–37K MRR (≈390 accounts), consistent with `docs/architecture/COST-MODEL.md`.

---

## 6. What changes the model

| Lever | Effect |
|---|---|
| Higher agency mix (40%) | ARPA → $140; break-even at ~260 accounts |
| Add-on attachment 30% | +$6/account; ARPA → $101 |
| Managed storage adoption 50% | COGS +$0.10–0.50/account; margin −1–2 pts |
| Hosted runners | COGS +$1–3/account; margin −3–8 pts |
| Support per ticket >$10 | Margin −5 pts at 0.2 tickets/project |
| Annual prepay 30% | Cash improvement; churn improvement |

---

## 7. CAC assumptions and reality check

| Channel | Est. CAC | Confidence |
|---|---:|---|
| Content/SEO | $60–150 | Low |
| GitHub Marketplace | $40–100 | Low |
| Founder network | $50–150 | Medium |
| Paid search | $300–800 | Low (likely unviable) |
| Agency partnerships | $200–500 | Medium |
| Conference/community | $150–400 | Low |

**Do not** assume paid acquisition works before testing. A $120 blended CAC requires mostly organic and marketplace channels.

---

## 8. Financial risks

1. **Churn** — the model's dominant risk; see §3.
2. **ARPA compression** — if the market anchors to $19/mo, break-even requires ~4× the accounts.
3. **Agency concentration** — a few large agencies churning can swing MRR; diversify.
4. **Support load** — stack diversity is the hidden cost; narrow scope protects margin.
5. **Hosted runners** — the fastest way to destroy margin; price separately.

---

## 9. Verdict

**RECOMMENDATION** — The unit economics work at the planned price and cost structure, provided churn stays ≤4%/month and support stays ≤0.1 tickets per project per month. Both are product-design problems (recurring schedule, narrow stacks, self-serve diagnostics), not finance problems. Track them from day one.
