# Release Plan

**Release philosophy:** ship the smallest trustworthy slice, gate every expansion on evidence, and make rollback boring. No release may weaken a trust surface.

---

## 1. Release sequence

| Release | Target | Audience | Scope | Gate |
|---|---|---|---|---|
| `0.1.0-alpha` | Week 6 | 5 design partners | CLI init/snapshot/verify/restore, GitHub Action, receipts | PRD-AC-001..004/006 |
| `0.2.0-beta` | Week 10 | 25 invited accounts | Control plane, export, plans, schedule, alerts | 10 paying, pen-test booked |
| `0.9.0-rc` | Week 14 | Public beta | Web console, MCP (read), drift, roles, audit | Pen test closed, DPA |
| `1.0.0` | Week 18 | GA | Managed storage, SLOs, status page, docs | 50 paying, SLO met 30 days |
| `1.1.0` | Q2 2027 | All | Multi-service, GitLab, client-side encryption | P2/P9 results |
| `1.5.0` | Q4 2027 | Agency | White-label, bulk, public badges | Agency ≥30% revenue |

---

## 2. Feature flags

| Flag | Default | Purpose |
|---|---|---|
| `scheduled_verification` | off → on at beta | Avoid cron load before readiness |
| `managed_storage` | off → on at GA | Cost/security gate |
| `mcp_server` | off → on for beta cohort | Security review |
| `agent_snapshot` | off | Explicit opt-in per project |
| `ai_diagnostics` | off | Optional, per workspace |
| `gitlab_ci` | off | Second ecosystem |
| `public_receipts` | off | Opt-in sharing |

Flags are evaluated server-side, audited on change, and removed within one release of full rollout.

---

## 3. Rollout mechanics

1. **Design partners:** tagged releases, changelog email, 30-min office hours.
2. **Private beta:** invite codes, in-app banner, weekly digest.
3. **Public beta:** self-serve, status page, docs, support SLA best-effort.
4. **GA:** published SLO, DPA, incident process, on-call rotation.

**Canary:** internal workspaces + 5% of new signups for 48 h; watch snapshot/verify success, error rate, latency. Roll back on >2× baseline error rate or any integrity failure.

---

## 4. Rollback plan

| Layer | Mechanism | Time | Data risk |
|---|---|---|---|
| CLI | Version pin; users can install previous | Minutes | None (local) |
| Action | Pin to previous tag/SHA | Minutes | None |
| Control plane | Blue/green or previous image | <15 min | None if migrations are backward-compatible |
| Database | Expand/contract migrations; no destructive change in same release | <30 min | Low |
| Feature | Disable flag | Seconds | None |
| Receipt schema | Never rolled back; v1 frozen | — | None |
| Signing key | Rotate forward; never reuse compromised key | <1 h | Old receipts remain verifiable |

**Rule:** every migration must be compatible with the previous application version for at least one release. A rollback must never require restoring the database.

---

## 5. Pre-release checklist

- [ ] All P0 tests pass; no quarantined trust-surface tests
- [ ] Receipt vector reproduced by all implementations
- [ ] Cross-tenant and authz matrix pass
- [ ] Secret corpus recall ≥95%, FP ≤5%
- [ ] Export restores on a clean VM
- [ ] Changelog + docs updated
- [ ] Rollback rehearsed in staging
- [ ] Support macros for new errors
- [ ] Status page components updated
- [ ] Security review for changed trust surfaces

---

## 6. Operational readiness (GA)

| Area | Requirement | Status |
|---|---|---|
| SLOs | 99.9% control plane; receipt write 99.99% | To define |
| On-call | Rotating, runbooks for R1–R5 | To staff |
| Backups | Postgres PITR; nightly receipt export | To implement |
| Monitoring | Availability, error rate, run categories, queue depth | To implement |
| Incident process | Severity levels, comms templates, post-mortems | To document |
| Security | Pen test closed; vuln SLA; disclosure policy | To complete |
| Legal | DPA, subprocessors, privacy policy, terms | To draft |
| Support | Hours, channels, response targets, macros | To define |
| Billing | Tax, refunds, plan changes, dunning | To test |
| Docs | Onboarding, stacks, troubleshooting, CLI reference | To write |

**GA is blocked if any trust-surface item is incomplete**, regardless of commercial pressure.

---

## 7. Communication plan

| Audience | Channel | Timing |
|---|---|---|
| Design partners | Email + Slack | Every release |
| Beta users | Changelog + in-app | Every release |
| Public | Blog + status page | GA and incidents |
| Security researchers | Disclosure policy | GA |
| Customers affected by incidents | Direct email | Within DPA timeline |

---

## 8. Post-release review

Within 7 days of each release:
1. Did activation/retention move?
2. Which errors increased?
3. Any near-miss on a trust surface?
4. What did support hear most?
5. One change to make next release smaller.

---

## 9. Decommissioning v1 features

The v1 permanent-hosting product is not part of the roadmap. Plan:

1. Keep the demo live but add a banner: "Legacy demo. Permahub's product is now verified continuity."
2. Stop marketing FlashNS and permanent hosting.
3. Provide export of existing manifests/records.
4. Do not delete user content; document that v1 uploads are permanent and cannot be removed.
5. Redirect docs to the new product; keep a compatibility note.

**Risk:** existing users may feel abandoned. Mitigation: direct email, free export, and a clear explanation that the new product solves a different, paid problem.
