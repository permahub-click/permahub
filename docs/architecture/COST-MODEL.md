# Cost Model

All prices are list prices accessed 2026-12-02 unless marked `ASSUMPTION`. The model is built to answer one question: **can a $49–$199/month product run at ≥80% gross margin without a hosted runner fleet?**

**Short answer: yes, if verification runs in customer CI and bundles live in customer storage.** If either assumption fails, margin falls below 60%.

---

## 1. Unit costs

### 1.1 Storage

| Item | Rate | Source |
|---|---:|---|
| Cloudflare R2 standard | $0.015/GB-month | developers.cloudflare.com/r2/pricing |
| R2 Class A (write) | $4.50/million | same |
| R2 Class B (read) | $0.36/million | same |
| R2 egress | $0 | same |
| S3 standard (reference) | ~$0.023/GB-month | ASSUMPTION (not re-verified) |

**Per-project storage assumption:** 0.6 GB average for 3 snapshots of a 200 MB repo (compressed), × $0.015 = **$0.009/month**. Even at 5 GB/project, $0.075/month.

### 1.2 Verification compute

| Mode | Cost to Permahub | Notes |
|---|---:|---|
| Customer CI (default) | **$0** | Customer pays CI minutes |
| Managed runner (optional, later) | 8 min × $0.008–0.016/min ≈ **$0.06–$0.13/run** | ASSUMPTION based on commodity Linux runners |
| 5 runs/project/month hosted | **$0.30–$0.65/project/month** | If managed runner is used |

### 1.3 Control plane

| Item | Rate | Monthly at 1,000 workspaces (est.) |
|---|---:|---:|
| Postgres managed (2 vCPU/4 GB + 100 GB) | ~$60–120/month | $120 |
| Workers paid / API compute | $5 min + requests | $25 |
| Durable Objects / KV (if used) | $0.20/GB-month + requests | $10 |
| Object storage (managed only) | $0.015/GB-month | variable |
| Email/Slack | $20–100 | $50 |
| Observability | $50–150 | $100 |
| **Fixed subtotal** | | **~$305/month** |

### 1.4 Payments and support

| Item | Rate | Notes |
|---|---:|---|
| Merchant of record | ~5% + $0.50/transaction | ASSUMPTION (Paddle/Stripe Tax style) |
| Support cost | ~$3–8/ticket | ASSUMPTION; target <0.1 tickets/project/month |
| Refunds/chargebacks | 1–2% of revenue | ASSUMPTION |

---

## 2. Per-account economics (base plan)

| Line | Team ($49/mo, 5 projects) | Agency ($199/mo, 20 projects) |
|---|---:|---:|
| Revenue | $49.00 | $199.00 |
| Storage (managed, 3 GB) | $0.05 | $0.30 |
| Verification (CI) | $0.00 | $0.00 |
| Control plane allocation | $0.30 | $1.20 |
| Payment fees (~5%) | $2.45 | $9.95 |
| Support allocation | $1.50 | $6.00 |
| **COGS** | **$4.30** | **$17.45** |
| **Gross margin** | **91%** | **91%** |

With hosted runners (weekly verification = 4.3 runs/month):
- Team: +$0.56 → GM 90%.
- Agency: +$2.24 → GM 90%.

**Conclusion:** storage is not the cost driver; payment fees and support are. Margin is structurally healthy if support stays low.

---

## 3. Scenario model

| Metric | 100 projects | 1,000 projects | 10,000 projects |
|---|---:|---:|---:|
| Paying accounts (assume 4 projects/account) | 25 | 250 | 2,500 |
| ARR (blended $95/account) | $28.5K | $285K | $2.85M |
| Storage (managed, 0.6 GB/project) | 60 GB → $0.90/mo | 600 GB → $9/mo | 6 TB → $90/mo |
| Control plane fixed | $305/mo | $305/mo | $900/mo |
| Payment fees (5%) | $119/mo | $1,188/mo | $11,875/mo |
| Support (0.1 ticket/project, $5) | $50/mo | $500/mo | $5,000/mo |
| **Total monthly cost** | **~$475** | **~$2,000** | **~$17,900** |
| **Gross margin** | **80%** | **92%** | **92%** |

*The 100-project case is margin-poor because fixed costs dominate; it still covers direct costs.*

---

## 4. Cost per verification

| Component | CI mode | Hosted mode |
|---|---:|---:|
| Compute | $0 (customer) | $0.06–0.13 |
| Storage reads/writes | ~$0.001 | ~$0.001 |
| Control plane writes | ~$0.0001 | ~0.0001 |
| **Total to Permahub** | **~$0.001** | **~$0.10** |

Dispatch and observation add no compute: one API call to start the workflow, one receipt upload, and an optional webhook receiver. At 1,000 projects × 4.3 runs/month that is ~4,300 webhook deliveries — well inside any free tier and not a separate line item.

**Pricing implication:** verification is nearly free to deliver in CI mode, so pricing should not be per-verification; it should be per-project with a cadence. Charging per verification would create a bad incentive (customers verify less).

---

## 5. Break-even and runway

| Fixed monthly (2 FTE + infra) | ~$33,000 |
|---|---:|
| Gross margin | 90% |
| Break-even MRR | ~$36,700 |
| Accounts at $95 ARPA | ~386 |
| Time to break-even (base plan) | ~30 months |

This is consistent with a seed-funded company that must raise once. It is not a bootstrap-in-12-months business.

---

## 6. Cost risks

| Risk | Impact | Mitigation |
|---|---|---|
| Customers demand hosted runners | COGS ×10–20 | Price as add-on; default CI |
| Managed storage grows to TBs per customer | Storage cost > price | Pass-through above included quota; lifecycle to infrequent access |
| Support load from stack diversity | Margin collapse | Narrow stacks; self-serve diagnostics; community recipes |
| Payment fees on small transactions | 5–8% of revenue | Annual plans; minimum plan price |
| CI provider API rate limits on reconciliation polling | Dispatch latency, support load | Webhooks first; bounded polling as fallback only |
| Egress if we ever proxy bundles | Unbounded | Never proxy by default; use presigned URLs |

---

## 7. Cost verdict

**RECOMMENDATION** — The architecture is economically sound at ≥250 paying accounts. The danger is not infrastructure cost; it is **support cost from unsupported stacks** and **hosted-runner creep**. Both must be controlled by product scope, not by hoping.

**Do not** price on storage bytes, and **do not** include unlimited hosted verification in a $49 plan.
