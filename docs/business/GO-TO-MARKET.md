# Go-To-Market

**GTM thesis:** developers do not buy "continuity"; they buy a command that answers "can I get back?" Ship a CLI they can run in five minutes, prove it in their CI, and let the receipt do the selling.

---

## 1. Initial customer

| Attribute | Definition |
|---|---|
| Segment | Small product teams (2–20 devs) and agencies (5–50 people, 20+ client projects) |
| Buyer | Technical founder/CTO or agency technical director |
| Trigger | Recent incident, audit/questionnaire, contractor churn, AI-agent adoption, provider migration |
| Geography | English-speaking: US, UK, Canada, Australia, then EU |
| Stack | Node/Bun or Python + Postgres, deployed to a PaaS/cloud |
| Anti-ICP | Enterprises requiring SOC 2 in year 1, hobbyists, web3 collectors |

---

## 2. Positioning for launch

- **Headline:** "Prove you can rebuild it."
- **Subhead:** "Permahub snapshots your project's buildable state and verifies — on a schedule — that it restores. You get a signed receipt, not a promise."
- **Primary CTA:** "Run it on one project" → copy command.
- **Secondary CTA:** "See a real receipt" → public receipt page.
- **Proof section:** an actual receipt (with limitations), a failure receipt, and the open verifier.

**Do not** launch with "permanent", "web3", "decentralized", or "sovereign" language. It attracts the wrong users and undermines the recovery story.

---

## 3. Channels (ranked)

| Rank | Channel | Why | Cost | Expected contribution |
|---|---|---|---|---|
| 1 | **GitHub Marketplace / Action** | Distribution where CI already runs | Low | High |
| 2 | **Founder content: "restore drills"** | Demonstrates the problem and the fix | Medium | High |
| 3 | **MCP registry / agent ecosystems** | Differentiated reach to AI-heavy devs | Low | Medium-high |
| 4 | **Agency partnerships** | Many projects per relationship | Medium | High (revenue) |
| 5 | **Developer communities** (HN, r/devops, Lobsters) | Credibility, spikes | Low | Medium |
| 6 | **Open-source verifier** | Trust + inbound from auditors | Low | Medium |
| 7 | **Paid search** | Intent capture | High | Low initially |
| 8 | **Conferences** | Relationships | High | Low-medium |

---

## 4. Launch sequence

### Phase A — Design partners (weeks 1–8)
- 7 partners (4 teams, 3 agencies), recruited from founder network and communities.
- White-glove onboarding; weekly check-in; one shared Slack channel.
- Goal: 5 passing receipts, 3 testimonials, 2 case studies with numbers.
- No public pricing; invoices at 50% for 6 months.

### Phase B — Private beta (weeks 9–16)
- Invite-only; 25 accounts; pricing page live.
- GitHub Action in Marketplace (unlisted → listed after 10 installs).
- Content: "The 15-minute restore drill", "What GitHub backups don't cover", "A receipt for your restore".
- Goal: 10 paying, activation ≥40%, first agency handover.

### Phase C — Public beta (months 5–7)
- Self-serve signup; free tier; status page; docs.
- Launch posts (HN Show HN, r/devops, MCP registry, Product Hunt optional).
- Goal: 50 paying, 100 projects verified monthly.

### Phase D — GA (months 8–9)
- Pen test complete, DPA, SLA, managed storage.
- First agency partnership announcement.
- Goal: 100 paying, $8–10K MRR.

---

## 5. Activation and value moments

| Moment | Definition | Target |
|---|---|---|
| First value | First PASS receipt | ≤24 h from signup |
| Activation | Project verified and schedule enabled | ≥40% of signups |
| Habit | 2 consecutive scheduled verifications | ≥25% of activated |
| Expansion | Second project or second seat | ≥30% by month 3 |
| Advocacy | Shared receipt or handover export | ≥10% by month 3 |

**Instrumentation:** funnel events are opt-in and pseudonymous; no code or file names.

---

## 6. Sales motion

| Segment | Motion | Owner |
|---|---|---|
| Self-serve teams | Product-led; no calls | Founder (support) |
| Agencies | Founder-led call + onboarding | Founder |
| Enterprise | Deferred to year 2; waitlist | — |

**Agency playbook:** 30-min call → restore one real client project live → propose Agency plan → handover template. This is the highest-conviction sales asset.

---

## 7. Content strategy

| Pillar | Examples | Frequency |
|---|---|---|
| Restore drills | "We tried to restore 10 open-source projects; 6 failed" | 2/month |
| Evidence | "Anatomy of a restore receipt" | 1/month |
| Agent continuity | "What your coding agent forgets between sessions" | 1/month |
| Build recipes | "Restoring a Postgres-backed Node app in CI" | 2/month |
| Incident analysis | Public post-mortems with permission | Opportunistic |

**Rule:** every post includes a reproducible command and a real receipt (pass or fail). No thought-leadership without evidence.

---

## 8. Partnerships

| Partner | Offer | Ask |
|---|---|---|
| GitHub | Action + Marketplace listing | Distribution |
| Cloudflare/AWS | Reference architecture for BYO bucket | Co-marketing |
| Agencies | White-label handover | Revenue share / referrals |
| Agent platforms | MCP tool listing | Distribution |
| Backup vendors | Verification engine | Integration/acquisition later |
| Standards bodies | Open receipt schema | Credibility |

---

## 9. GTM metrics

| Metric | Target (month 6) | Target (month 12) |
|---|---:|---:|
| Signups | 400 | 1,500 |
| Activation (PASS receipt) | 40% | 50% |
| Trial → paid | 8% | 10% |
| Paying accounts | 25 | 100 |
| Blended CAC | <$150 | <$120 |
| Organic share of signups | 60% | 70% |
| Agency share of revenue | 20% | 30% |

---

## 10. GTM risks

1. **"Backup" framing** invites price comparison; lead with proof and handover.
2. **Marketplace dependency** — GitHub can change rules; build direct email list from day one.
3. **Content takes time** — start 8 weeks before launch; do not expect immediate traffic.
4. **Agency sales is founder-bound** — document the playbook before hiring.
5. **Launch spike ≠ retention** — measure week-4 verification, not signups.
