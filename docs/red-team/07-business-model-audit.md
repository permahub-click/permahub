# 07 — Business Model Audit

**Subject:** $49 Team / $199 Agency / $1,500+ Enterprise, 88–91% gross margin, CAC, churn, LTV, per-project pricing, and the assumption that verification is recurring.

**Method:** re-derive the model from the substitute set and from realistic cost-to-serve; test whether the base case can reach the package's own break-even.

---

## 1. The price is set against the wrong anchor

The package anchors $49 to "one hour of senior engineer time per month". Buyers do not anchor to abstract engineer time; they anchor to **the invoice they already pay for the adjacent job**.

| Substitute | Price | Unit | Cost for a 5-project team |
|---|---:|---|---:|
| Cloudback | $10/mo | 10 repositories | **$10/mo** |
| BackupLABS | $9.60/mo | Essentials tier | **$9.60/mo** |
| Rewind (Pro) | $4/user/mo | seat | **$24/mo** (6 users) |
| GitProtect Cloud Pro | $50/mo | 40 repositories | **$18–50/mo** |
| GitHub + 400-day artifacts | $0 | included | **$0** |
| **Permahub Team** | **$49/mo** | 5 projects | **$49/mo** |
| **Permahub Agency** | **$199/mo** | 20 projects | **$199/mo** (or $519 at 60 projects) |

**Finding:** Permahub Team is **5× Cloudback**, **2–5× GitProtect**, and **2× Rewind** for a buyer who categorises all four as "backup". The package's answer is "we sell evidence, not bytes" — a positioning claim, not evidence of willingness to pay. No test has been run with the competing invoice on the table.

The **Agency** comparison is worse: an agency with 60 client projects pays $199 + 40×$8 = **$519/mo**, versus **$75/mo for 100 repositories** on Cloudback. The agency is the segment with the highest claimed willingness to pay and the worst price optics.

### 1.1 Enterprise $1,500/mo is below the cost of selling it

Enterprise requires SSO/SCIM, audit export, DPA, pen test, retention policy, SLA, and a self-hosted verifier option (PRD §20, V2). $1,500/mo = $18k/yr. Typical enterprise procurement costs (security review, DPA negotiation, pen-test evidence, SOC 2 report, annual reassessment) exceed that in the first year for most vendors. **Either the enterprise price is ≥$40–60k/yr, or enterprise should be explicitly deferred rather than listed as a tier.** Listing it at $1.5k anchors the whole product as cheap and still fails to cover the compliance cost.

### 1.2 Per-project pricing invites the wrong behaviour

- "Staging and production as separate projects" (`05-business-model.md` §6) means a single app costs 2 units — customers read this as a tax on prudence.
- Monorepos are undefined; the package says "one project per app", which means a 6-app monorepo is 6 units.
- Environments, previews and short-lived branches have no defined unit.

The packaging will generate a steady stream of "why am I paying for 14 projects" support conversations — the most expensive kind, because they end in downgrade or churn.

**Recommendation:** price per **organization** with a generous project allowance and a hard cap, not per project. It removes the nickel-and-dime objection, matches the competitor unit (account/repository-count bands), and makes expansion a seat/retention conversation rather than a metering dispute.

---

## 2. Gross margin: 88–91% is optimistic by 10–20 points

The package's COGS is payments (5%) + storage (~$0.05) + control plane (~$0.30) + support ($1.50–$6.00). Everything hinges on support.

**Why support is understated for *this* product:** the product's core experience is a **failed build**. Every failure that the user does not understand becomes a ticket. Build failures are stack-specific, environment-specific and frequently not the user's fault (registry outage, base-image change, native dependency). Support cost per account is therefore structurally higher than for a backup tool, where failures are rare and the resolution is "click restore".

| Line (Team, $49) | Package | Realistic | Basis |
|---|---:|---:|---|
| Payment fees | $2.45 | $2.45 | 5% merchant of record |
| Storage | $0.05 | $0.05 | BYO default |
| Control plane | $0.30 | $0.30 | allocation |
| Support | $1.50 | **$6.00** | 0.4 tickets/account/mo × $15 loaded cost |
| **COGS** | **$4.30** | **$8.80** | |
| **Gross margin** | **91%** | **82%** | |

At 0.8 tickets/account/month (plausible in year 1, when every stack is new), support is $12 → **GM 71%**. The package's own `COST-MODEL.md` §6 identifies "support load from stack diversity" as the margin risk and then does not price it.

**Second inconsistency:** `05-business-model.md` §3 puts "verification compute per project/month" at **$0.40–$1.50**, while `COST-MODEL.md` §4 says **$0.001 (CI mode)** and $0.10 (hosted). The two documents differ by three orders of magnitude on the same line.

**Verdict:** 82% GM is achievable; 88–91% is a best case that assumes a support burden this product category cannot assume. Do not put 90% in an investor deck.

---

## 3. CAC and payback

| Input | Package | Comment |
|---|---:|---|
| CAC self-serve | $120 | Requires ~$9.60 fully-loaded cost per signup at 8% trial→paid. Only achievable with near-zero-cost organic. |
| CAC agency | $450 | Plausible for founder-led, but excludes the white-glove onboarding time (`GO-TO-MARKET.md` §6 promotes "restore one real client project live" — 3–5 hours per agency) |
| Trial → paid | 8% | `ASSUMPTION`, no benchmark cited |
| Payback | 2.7 months | Arithmetic at 91% GM; becomes **4.9 months** at 82% GM and $200 CAC |

**Missing from CAC:** the cost of a failed onboarding. E3's success bar is 7/10 unaided in <15 minutes; if only 5/10 succeed, the other 5 consume roughly an hour of engineering support each, which at 1,500 signups/year is ~750 hours — more than a third of an engineer.

**Verdict:** CAC is plausible only if activation holds at ≥70% unaided. That is an unvalidated product assumption, not a marketing efficiency.

---

## 4. Churn is the whole business, and the evidence is against the target

The package targets 1.5%/month and admits the model "fails at ≥6%". Its own sensitivity table shows LTV:CAC falling from 24× to 9× between 1.5% and 4%.

**Why 1.5% is implausible for this product:**

1. **SMB developer tools churn at 3–7%/month** in the absence of a compliance forcing function. The package cites no benchmark for 1.5%; it labels it a "target".
2. **The purchase is insurance-shaped.** Insurance is bought after a scare and renewed on inertia, not on weekly engagement. A weekly email that says "still passing" is not engagement; it is wallpaper.
3. **The product's success state is silent.** A green badge produces no action. Products whose success state is "nothing happened" churn.
4. **The failure state is annoying.** A red badge in a tool that does not block deploys is a nag that gets muted — and a muted tool is a cancelled tool.

### 4.1 Modelling low verification frequency

| Scenario | Behaviour | Effective churn | 36-month outcome (base adds) |
|---|---|---:|---|
| **Engaged** | Verifies weekly, acts on FAIL, references receipts in handover | 2%/mo | ~600 accounts, ~$540k ARR |
| **Insurance** | Buys once, verifies a few times, keeps paying from inertia | 4–5%/mo | ~280 accounts, ~$250k ARR |
| **One-and-done** | Buys after an incident, never verifies again, cancels at renewal | 8–12%/mo (annual cliff) | ~90 accounts, ~$80k ARR |

**The one-and-done case is fatal and is the most likely.** It also produces a distinctive, dangerous revenue curve: strong early months (incident-driven), then a renewal cliff at month 10–12 that looks like product-market fit during the trial period and like a broken business after the first renewal cycle.

### 4.2 Why the North Star makes this worse

The North Star metric — "projects with a verified restore in the last 30 days" — *falls* when customers stop verifying, even though they are still paying. The team will therefore optimise for verification frequency (more scheduled runs, more nudges), which increases nagging and accelerates churn. **The metric and the retention goal are in tension.** A better North Star: "projects whose latest receipt is referenced outside Permahub" (handover/audit usage), because that is the behaviour that creates switching cost.

---

## 5. Break-even: a knife-edge, not a verdict

**Correcting my own earlier claim.** I wrote that the base case "never reaches break-even under either assumption set." Re-checked, that is false under the package's own inputs: 90% GM × $95 ARPA = $85.50 of gross profit per account, which covers the $73.33 needed at 450 accounts. It is true only under the recomputed inputs, where the business is ~12% short. Both inputs are unmeasured, so the sign of the answer is unmeasured too.

**Accounts needed = $33,000 ÷ (gross margin × ARPA):**

| GM \ ARPA | $70 | $80 | $95 | $110 |
|---|---:|---:|---:|---:|
| 78% | 604 | 529 | 445 | 385 |
| 82% | 575 | 503 | 424 | 366 |
| 90% | 524 | 458 | 386 | 333 |

At the base-case ~450 accounts, break-even requires **gross profit per account ≥ $73.33/month**. The flip points:

- **ARPA ≥ $89.43** at 82% GM → clears.
- **GM ≥ 91.7%** at $80 ARPA → clears.
- At 82% GM and $80 ARPA → **$65.60/account, a 12% shortfall.**

**Honest conclusion:** the ending position is within roughly ±15% of break-even, and the sign is decided by ARPA and support cost, not by market size. That is a fragile plan, not the structural failure I stated.

**What does survive the re-check:** cumulative burn. Even at break-even in month 36, the ramp determines cash — roughly **$640k** at a linear ramp to 450 accounts with 82% GM and $80 ARPA, and **$300–450k** on the package's more aggressive cohort. Break-even timing and funding need are different questions; the package answers only the first.

**Consequence (unchanged in direction, weaker in force):** do not describe the business as "capital-efficient" or "break-even at 386 accounts". Model 4% churn, 82% GM and $80 ARPA as the base; present 78% GM and $70 ARPA as the stress case; treat break-even as something bought with ACV, not delivered by the plan.

---

## 6. Recurring verification: would anyone pay for it?

The package asserts yes. The evidence says "unknown, and probably not without an external requirement".

| Buyer motivation | Recurring? | Evidence |
|---|---|---|
| Fear of an incident | **No** — decays | Insurance-shaped; the scare fades |
| Compliance/audit evidence | **Yes** | Requires a named auditor/standard that accepts the receipt — none identified |
| Client contract obligation | **Yes** | Requires an agency to make it a deliverable — plausible, untested (E7) |
| Cyber-insurance questionnaire | **Yes** | Not researched; a real and growing forcing function |
| Technical due diligence / M&A | **No** — discrete | High willingness to pay, one-off; direction C |
| Team hygiene / engineering pride | **Weakly** | Real for some teams; not a budget line |
| **Agent checkpointing** | **Yes, high frequency** | But unservable by the current capture design (`04`) |

**The honest conclusion:** recurring verification is a *compliance* product, not an *engineering* product. It only recurs when someone outside the team demands the evidence. **Find that someone before building the scheduler.** If they do not exist, the correct product is a discrete handover/transfer service (direction C) priced per engagement, with no subscription pretence.

---

## 7. Findings

| ID | Finding | Status | Severity |
|---|---|---|---|
| RT-007 | $49/$199 priced 2–5× above substitutes for the same buyer category, untested | CONFIRMED (price comparison) | CRITICAL |
| RT-012 | Prior SAM is an unpenetrated TAM: ~1.6× unit effect, ~20× only at ≤8% penetration, <5× at ≥32% | PARTIALLY CONFIRMED | HIGH |
| RT-056 | 88–91% GM understates support COGS by 5–20 points for a failure-heavy product | CONFIRMED (modelling) | HIGH |
| RT-057 | 1.5%/month churn target unsupported; model fails at the likely 4–8% | CONFIRMED (sensitivity + category behaviour) | CRITICAL |
| RT-058 | LTV:CAC 24× is a red flag indicating an unrealistic churn input, presented as strength | CONFIRMED | HIGH |
| RT-059 | Per-project pricing creates nickel-and-dime objections and undefined units (monorepo, environments) | CONFIRMED | MEDIUM |
| RT-060 | Enterprise $1,500/mo below cost-to-serve for the stated requirements | CONFIRMED | MEDIUM |
| RT-061 | Verification compute cost differs by 3 orders of magnitude between two documents | CONFIRMED | LOW |
| RT-062 | North Star metric ("verified in last 30 days") conflicts with retention mechanics | CONFIRMED | MEDIUM |
| RT-063 | Free tier caps verification at 5/month while the docs argue metering is a bad incentive | CONFIRMED | LOW |
| RT-064 | "Capital-efficient / low capex" framing contradicted by ~$0.3–0.65M cumulative burn to month 36 | CONFIRMED | MEDIUM |

**Resolution path:** re-price from the substitute set (organization-based, $19–39 entry, $99–149 agency, enterprise deferred); set GM at 78–82%; model churn at 4% base and 8% stress; add a compliance-forcing-function experiment before building scheduling; replace the North Star with a handover-reference metric.
