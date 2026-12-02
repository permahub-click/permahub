# 05 — Business Model

## 1. Revenue model options

| Model | How it works | Pros | Cons | Fit |
|---|---|---|---|---|
| Per-seat SaaS | $/developer/month | Predictable; familiar | Punishes agencies with many small projects; low seat counts | Medium |
| Per-project | $/active project/month | Maps to the unit of value (a recoverable project) | Requires project limits/definition; can discourage breadth | **High** |
| Storage-based | $/GB/month | Simple; aligns with cost | Commodity pricing; customers compare to R2/S3; no value capture | Low |
| Verification-based | $/verification or $/verified project | Aligns price with the costly action and the evidence produced | Metering complexity; customers ration verification | Medium |
| Flat team plan | One price per team | Simple; easy to buy | Leaves agency revenue on the table | Medium |
| Enterprise contract | Annual, quote-based | High ACV | Requires compliance; long cycle | Later |

**SELECTED: hybrid of per-project plans + included verification cadence + storage pass-through.**

Rationale: the unit of value is *a project that can be proven recoverable*, and agencies have many projects. A per-project model captures agency value without punishing headcount, and it gives a natural expansion path (more projects, more history, more environments).

---

## 2. Packaging (provisional, to be tested in E4)

| Plan | Price | Included | Target |
|---|---:|---|---|
| **Free** | $0 | 1 project, manual verify, 7-day receipt history, BYO bucket | Trial, OSS, hobby |
| **Team** | **$49/month** per workspace (up to 5 projects) + $10/project beyond | Weekly scheduled verification, 12-month history, 3 seats included ($8/extra), Slack/email alerts | Small product teams |
| **Agency** | **$199/month** (up to 20 projects) + $8/project beyond | Client handover exports, white-label receipts, bulk operations, 10 seats | Agencies/consultancies |
| **Enterprise** | From $1,500/month | SSO/SCIM, audit export, retention policy, DPA, support SLA, self-hosted verifier option | Platform teams (year 2+) |
| **Storage** | Pass-through | BYO bucket free; managed storage at $0.03/GB-month (≈2× R2 cost) | Convenience |

**Price logic:** $49/month is below the threshold where a founder needs approval, and roughly the cost of one hour of a senior engineer's time per month — the unit in which the value is naturally expressed. Agency pricing is per-project because their pain scales with client count.

**Assumption to validate:** median acceptable price for a 6-person team ≥$50 (E4). If <$25, move to $29 with stricter limits or a usage-based model.

---

## 3. Unit economics (summary; detail in `docs/business/UNIT-ECONOMICS.md`)

| Item | Value | Basis |
|---|---:|---|
| Blended ARPA (month) | $95 | Mix of Team and Agency, base case |
| Gross margin target | 80% | Storage pass-through and verification compute are the variable costs |
| Verification compute per project/month | $0.40–$1.50 | Runs in customer CI (zero infra cost) or optional hosted runner |
| Storage per project | ~0.2–2 GB bundle | 3 snapshots × repo size; R2 $0.015/GB-month |
| CAC target (self-serve) | $120 | Content + marketplace + trials |
| Payback | <3 months | At $95 ARPA and 80% GM |
| Logo churn target | <1.5%/month | Requires recurring value, not one-time insurance |

**Critical dependency:** if verification runs on Permahub-hosted runners, compute cost rises 5–20× and margins fall below 60%. The architecture deliberately avoids that for MVP.

---

## 4. Revenue mix over time

| Year | Self-serve | Agency | Enterprise | Total ARR (base) |
|---|---:|---:|---:|---:|
| 1 (2026–27) | $32K | $8K | $0 | $40K |
| 2 | $280K | $120K | $20K | $420K |
| 3 | $540K | $380K | $120K | $1.04M |

*Figures use the blended $95 ARPA from `docs/business/UNIT-ECONOMICS.md`; month-36 MRR is ~$85.5K.*

---

## 5. Cost structure

| Cost | Year 1 | Notes |
|---|---:|---|
| Engineering (2 FTE) | $300K | Largest cost; founder-heavy |
| Control plane (Workers/D1/R2) | $3–10K | Low at this scale |
| Verification infrastructure | $0–5K | Customer CI first |
| Support | $20K | Founder + part-time |
| GTM/content | $30K | Content, marketplace, events |
| Legal/security (DPA, pen test) | $25K | Needed before enterprise |
| **Total** | **~$380–400K** | Seed-scale |

---

## 6. Expansion and retention mechanics

1. **Project expansion** — agencies add client projects; teams add services.
2. **History expansion** — longer retention of receipts (12 → 36 months) as a paid add-on.
3. **Environment expansion** — staging/production environments as separate projects.
4. **Seat expansion** — viewers (clients, auditors) as free or paid seats.
5. **Enterprise upgrade** — SSO, audit export, DPA, SLA.
6. **Verification frequency** — daily verification as a premium tier.

**Retention loop:** weekly receipt email/Slack → visible PASS trend → if FAIL, immediate action → receipt referenced in handover/audit → switching cost rises.

---

## 7. Billing boundaries (what is in and out)

| In scope for v1 | Out of scope |
|---|---|
| Card payments via a merchant of record (e.g. Stripe/Paddle) | Crypto payments, invoicing, purchase orders |
| Project/seat counting and limits | Usage-based metering of API calls |
| 14-day trial, self-serve upgrade/downgrade | Sales-assisted contracts, custom SLAs |
| Refunds within 14 days | Enterprise procurement workflows |

**RECOMMENDATION** — Use a merchant of record to avoid global tax/VAT handling in year 1. Do not build billing infrastructure beyond plan checks and webhooks.

---

## 8. Business-model risks

| Risk | Impact | Mitigation |
|---|---|---|
| Customers buy once, churn after an incident | Fatal to subscription | Recurring schedule, drift alerts, evidence reports |
| Free tier cannibalizes paid | Revenue stall | Limit history and schedules, not core safety |
| Storage costs exceed price | Margin loss | BYO bucket default; pass-through pricing |
| Verification compute grows | Margin loss | Customer CI; caching; frequency tiers |
| Platform bundling | Price ceiling | Cross-provider + agency handover differentiation |
| "Verified" liability | Legal exposure | Precise receipt scope, disclaimers, no guarantee language |

---

## 9. Model verdict

**RECOMMENDATION** — A per-project subscription with included verification cadence is the most credible model for this product and buyer. It is testable before building billing (E2/E4), aligns price with value, and scales from a $49 team plan to a $199 agency plan without a sales team. Enterprise is a year-2 expansion, not a year-1 assumption.
