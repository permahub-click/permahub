# Pricing Strategy

**Goal:** find a price that (a) a technical founder can approve without procurement, (b) reflects the value of verified recovery, and (c) survives agencies with many small projects.

**Status:** provisional. Every number is a hypothesis to test in E2/E4. No pricing is final before 10 paid accounts.

---

## 1. What the market already pays

| Product | Price | Unit | What it tells us |
|---|---:|---|---|
| GitHub Team | $4/user/mo | seat | Developer tools anchor low |
| GitLab Premium | $29/user/mo | seat | All-in-one platform premium |
| JFrog Pro | $150/mo list (+$1.25/GB) | account + usage | Artifact infrastructure is expensive |
| Sonatype Nexus Pro | $7,500/yr self-hosted | account | Enterprise registry pricing |
| Veeam / Rubrik | Quote; thousands/yr | workload | Recovery budgets exist but are enterprise |
| Pinata | $20/mo (1 TB) | storage | Storage is cheap and price-anchored low |
| Filebase | $7.50/mo (500 GB) | storage | Same |
| restic/borg | Free | — | DIY substitute at $0 |
| Backblaze personal backup | ~$99/yr | device | Consumers pay ~$8/mo for backup |

**OBSERVATION** — There is no published price for "verified project restore". The closest anchors are backup (~$8–20/mo) and developer tooling ($4–29/seat). A price above $50/mo must be justified by *evidence produced*, not storage.

---

## 2. Pricing principles

1. **Charge for verification and evidence, not bytes.** Storage is a pass-through.
2. **Price per project, not per seat.** The unit of value is a recoverable project; agencies have many.
3. **Make the entry price a card-swipe.** $49/mo needs no approval at a 6-person startup.
4. **Never gate safety.** Free tier includes real verification (manual), not a fake demo.
5. **Limit history and cadence, not integrity.** Paid tiers buy retention and automation.
6. **No overage surprises.** Hard limits with a clear upgrade path, not silent overages.
7. **Annual discount only after retention is proven.**

---

## 3. Model comparison

| Model | Revenue at 100 teams | Alignment | Complexity | Verdict |
|---|---:|---|---|---|
| $19/seat × 6 | $11.4K/mo | Weak (viewers don't pay) | Low | Too cheap; penalizes teams |
| $99 flat/team | $9.9K/mo | Medium | Low | Leaves agency money on table |
| **$49 + $10/project** | **~$6–9K/mo** | **Strong** | Medium | **Chosen** |
| $0.10/verification | Variable, low | Punishes verification | High | Wrong incentive |
| $0.05/GB | ~$300/mo | Commodity | Low | No value capture |

---

## 4. Packaging (v1)

| Plan | Price | Projects | Seats | Verification | History | Storage |
|---|---:|---:|---:|---|---|---|
| Free | $0 | 1 | 1 | Manual, 5/month | 7 days | BYO |
| **Team** | **$49/mo** | 5 included, $10/project after | 3 included, $8/seat after | Weekly scheduled + manual | 12 months | BYO; +$0.03/GB managed |
| **Agency** | **$199/mo** | 20 included, $8/project after | 10 included, $8/seat after | Daily or weekly + manual | 24 months | BYO; managed included 50 GB |
| Enterprise | from $1,500/mo | Custom | Custom | Custom cadence | Custom | Managed/BYO/self-host |

**Add-ons:** extra retention (+$19/mo per 12 months), daily verification on Team (+$19/mo), white-label receipts (Agency included).

**Why $49:** one hour of senior engineer time per month; below the "ask permission" threshold; 2.5× the nearest backup tool, justified by executed evidence.
**Why $199 for 20 projects:** $10/project/month, which an agency can bill to a client or absorb in a retainer.

---

## 5. Free tier design

| Included | Excluded | Rationale |
|---|---|---|
| 1 project, 1 seat | Scheduled verification | Lets a developer prove value on a real project |
| Manual verify (5/month) | 12-month history | Enough to trust, not enough to run a business |
| Receipt + export | Managed storage | Export proves portability |
| BYO storage | Team roles | Natural upgrade triggers |

**Abuse controls:** email verification, one free workspace per user, storage cap 5 GB, verification rate limits.

---

## 6. Willingness-to-pay evidence and tests

| Signal | Source | Confidence |
|---|---|---|
| Backup consumers pay ~$8/mo | Backblaze pricing | Medium (different buyer) |
| Devs pay $4–29/seat for workflow tools | GitHub/GitLab pricing | High |
| Enterprises pay thousands for recovery | Veeam/Rubrik market | High (different segment) |
| Agencies bill per project | Agency economics | Medium (inferred) |
| **SMBs will pay $49 for verified restore** | **Hypothesis** | **Low — must test** |

**Tests:**
- E2: charge $250–500 for a concierge restore; measure conversion.
- E4: Van Westendorp questions + a real checkout at $29/$49/$99.
- Post-launch: price A/B on the Team plan (not on Free).

**Kill/pivot:** if median acceptable price < $25, switch to $29 with 3 projects and stricter limits, or move to a per-verification credit model for agencies.

---

## 7. Discounting and contracts

| Situation | Policy |
|---|---|
| Annual prepay | 2 months free (16.7%) after 6 months of retention data |
| Design partners | 50% for 6 months in exchange for feedback + logo (max 10) |
| OSS maintainers | Free Team indefinitely (application-based) |
| Nonprofits/education | 50% |
| Enterprise | Annual, invoiced, net 30; no discount below $1,500/mo |

**Do not discount** below $39/mo for Team; it anchors the category as a cheap backup tool.

---

## 8. Pricing risks

| Risk | Effect | Mitigation |
|---|---|---|
| Compared to $7.50 backup | Price resistance | Sell receipts/handover; show cost of one failed restore |
| Agencies have 60 projects | Bill shock at $199+ | Volume tiers; per-client pass-through |
| Free tier is enough | Low conversion | Limit schedule/history, not safety |
| Enterprise expects per-seat | Procurement friction | Offer per-seat enterprise quote |
| Payment fees on $49 | 5%+ of revenue | Annual plans; minimum price |

---

## 9. Pricing verdict

**RECOMMENDATION** — Launch with Free + $49 Team + $199 Agency, per-project limits, BYO storage, and a single paid add-on (retention). Validate before building annual contracts or usage metering. The pricing must make the **receipt** the thing being bought, not the gigabyte.
