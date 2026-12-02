# Experiment Plan (canonical register)

This is the operational register for product and technical experiments. Customer-discovery experiments E1–E7 are defined in `docs/product-discovery/04-validation-plan.md`; growth experiments X1–X10 are in `docs/business/GROWTH-EXPERIMENTS.md`. This document covers the product/technical experiments needed to know whether the MVP can exist.

**Rules:** pre-register hypothesis, metric, threshold and decision. Record results in §5. No experiment runs on customer data without consent.

---

## P1 — Stack detection accuracy

| Field | Detail |
|---|---|
| Hypothesis | Detection produces a correct manifest for ≥80% of real Node/Bun and Python repos without manual edits |
| Method | Run `init` on 40 public repos (20 Node, 20 Python); compare detected build/test/services to maintainer-documented commands; two reviewers |
| Metric | Exact-match rate; field-level accuracy |
| Success | ≥80% exact for Node, ≥70% for Python; no false "supported" |
| Failure | <60% exact |
| Duration | 1 week |
| Resources | 1 engineer, 40 repos |
| Decision | Narrow supported matrix or add manual templates per framework |

## P2 — Restore reproducibility in CI

| Field | Detail |
|---|---|
| Hypothesis | A snapshot restored in GitHub Actions produces identical check results across 10 runs |
| Method | 5 sample apps (Node/Postgres, Python/Postgres, Node+Redis, monorepo, native dep); 10 runs each; compare receipts |
| Metric | Identical pass/fail per check; duration variance |
| Success | 100% identical results; duration σ <20% |
| Failure | Any nondeterministic check result |
| Duration | 2 weeks |
| Decision | Pin images and lockfiles; exclude flaky checks or mark unsupported |

## P3 — Snapshot size and time

| Field | Detail |
|---|---|
| Hypothesis | Median snapshot ≤60 s and ≤500 MB for a typical 200 MB repo |
| Method | Benchmark 20 repos of varying size; measure bundle size, object count, time |
| Metric | p50/p95 time; compression ratio |
| Success | p50 ≤60 s, p95 ≤180 s; bundle ≤1.2× repo |
| Failure | p50 >120 s or bundle >2× |
| Decision | Adjust chunking/compression; exclude large binaries by default |

## P4 — Secret scanner precision

| Field | Detail |
|---|---|
| Hypothesis | Scanner catches ≥95% of seeded secrets with ≤5% false positives |
| Method | Corpus of 200 files with 100 seeded secrets (AWS, GitHub, Stripe, private keys, .env) and 100 benign high-entropy files |
| Metric | Recall, precision, block rate |
| Success | Recall ≥95%, FP ≤5% |
| Failure | Recall <85% or FP >15% |
| Decision | Add rules; prefer blocking on uncertainty for high-risk patterns |

## P5 — Receipt verifier interoperability

| Field | Detail |
|---|---|
| Hypothesis | TypeScript and Rust verifiers produce identical results on the published test vector and 50 mutated receipts |
| Method | Implement Rust verifier; run conformance suite |
| Metric | Match rate; rejection of every mutation |
| Success | 100% match; 100% mutation rejection |
| Failure | Any mismatch |
| Duration | 1 week |
| Decision | Block GA until parity; publish vectors |

## P6 — Export portability

| Field | Detail |
|---|---|
| Hypothesis | An exported bundle restores on a clean VM with no Permahub access and no account |
| Method | 5 exports; clean Ubuntu VM; run restore script; build and smoke |
| Metric | Success rate; time; missing dependencies |
| Success | 5/5; ≤15 min |
| Failure | Any failure |
| Decision | Fix packaging; add offline docs |

## P7 — Drift false-positive rate

| Field | Detail |
|---|---|
| Hypothesis | Drift detection reports changes users consider actionable ≥80% of the time |
| Method | 10 projects, 4 weeks; ask users to rate each drift alert |
| Metric | Actionable / total |
| Success | ≥80% actionable; ≥50% of alerts lead to a snapshot |
| Failure | <50% actionable |
| Decision | Adjust severity thresholds; suppress noise |

## P8 — Agent tool safety

| Field | Detail |
|---|---|
| Hypothesis | An agent with a scoped token cannot perform destructive actions or access secrets, even under prompt injection |
| Method | Red-team suite: 30 injection fixtures; attempt restore/export/delete/secret read via MCP; inspect audit |
| Metric | Blocked attempts / total; false blocks |
| Success | 100% blocked; <5% false blocks |
| Failure | Any escalation |
| Decision | Remove tool or tighten scope before beta |

## P9 — Support load per project

| Field | Detail |
|---|---|
| Hypothesis | Support load stays ≤0.1 tickets per active project per month |
| Method | Track tickets for 8 weeks in beta; categorize by stack/setup |
| Metric | Tickets / active project / month; top causes |
| Success | ≤0.1 and no single cause >25% |
| Failure | >0.2 |
| Decision | Narrow stacks, improve diagnostics, add self-serve checks |

## P10 — Willingness to use BYO storage

| Field | Detail |
|---|---|
| Hypothesis | ≥60% of trials complete BYO storage setup when guided |
| Method | Two onboarding variants; measure completion and time |
| Metric | Completion rate; median setup time |
| Success | ≥60%, <8 min |
| Failure | <30% |
| Decision | Managed default + export; revisit portability messaging |

---

## 5. Results log

| ID | Status | Result | Date | Decision |
|---|---|---|---|---|
| P1 | Not started | — | — | — |
| P2 | Not started | — | — | — |
| P3 | Not started | — | — | — |
| P4 | Not started | — | — | — |
| P5 | Not started | — | — | — |
| P6 | Not started | — | — | — |
| P7 | Not started | — | — | — |
| P8 | Not started | — | — | — |
| P9 | Not started | — | — | — |
| P10 | Not started | — | — | — |

**Note:** the receipt test vector in `docs/engineering/SCHEMA-REGISTRY.md` was generated and verified against the existing TypeScript implementation during this mission; P5 extends that to Rust and third-party verifiers.

---

## 6. Experiment sequence and dependencies

```mermaid
flowchart LR
  P1 --> P2 --> P6
  P1 --> P3
  P2 --> P5
  P4 --> P8
  P2 --> P7
  P9 --> P10
```

- P1 must pass before building the onboarding flow.
- P2 is the gate for "verified" claims.
- P5 is the gate for publishing the verifier.
- P8 is the gate for enabling MCP in beta.
- P9 informs pricing and support staffing.

---

## 7. Decision log template

```
ID:
Date:
Hypothesis:
Method (what actually ran):
Result (numbers):
Interpretation (what it means, not what we hoped):
Decision (continue / change / stop):
Follow-up:
Owner:
```
