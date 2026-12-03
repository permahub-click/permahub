# 01 — Strategic Red Team

**Scope:** independent adversarial review of the Permahub Product Discovery & Definition package (`docs/`, 52 files, ~8,765 lines).
**Method:** every load-bearing claim re-checked against primary sources (vendor docs, pricing pages, standards) or against the repository itself. Nothing accepted because a prior document asserted it.
**Date:** 2026-12-03. **Reviewer stance:** hostile. The prior package is treated as a set of hypotheses to break, not a conclusion to defend.

**Classification used throughout:** `CONFIRMED` (evidence supports it), `PARTIALLY CONFIRMED` (true but materially incomplete), `UNSUPPORTED` (no evidence; may still be true), `FALSE` (evidence contradicts it), `UNKNOWN` (cannot be determined from available evidence).

Issue IDs (`RT-nnn`) resolve to `09-issue-register.md`.

---

## 1. Executive verdict

The direction is **directionally right and commercially weaker than the package claims**. Four findings dominate:

1. **The USP as written is false** (`RT-001`). At least five shipping products already execute restore or recovery verification and produce pass/fail evidence: GitProtect (free sandbox test-restore + DR testing), Veeam SureBackup ("Full recoverability testing", scheduled, with reports), Veeam Recovery Orchestrator (scheduled checks/tests of recovery plans with compliance reports), AWS Resilience Hub (pre-configured resilience tests with pass/fail and auto-generated reports), Azure Chaos Studio (scenario runs producing shareable evidence reports). The package's central sentence — *"the only continuity tool that proves a project restores by actually restoring it"* — cannot survive contact with a buyer who already owns Veeam, or who can buy GitProtect for $18/month.
2. **"Complete buildable state" is not what the snapshot captures** (`RT-002`, `RT-003`). A `git bundle` captures committed objects and refs. It does not capture staged, unstaged or untracked files, Git LFS objects, submodule contents, `.gitignore`d generated artifacts, or `.git` internals. The package's own growth thesis — agent checkpoints — depends on capturing exactly the state a bundle cannot see.
3. **The receipt does not attest what the product says it attests** (`RT-004`, `RT-005`, `RT-009`). The trust model is unspecified at the points that matter: who holds the signing key in a CI-executed design, whether a customer can mint their own PASS, what "issuer: permahub" means when Permahub never observed the run, and how keys rotate or revoke. Separately, a PASS asserts that declared commands exited zero — not that the software runs, and certainly not that it can be recovered operationally.
4. **The market figure is an unpenetrated TAM labelled as SAM** (`RT-012`, `RT-013`). Sizing is built on developer headcount × an invented per-developer spend. Converting to organizations is only a ~1.6× effect: the unpenetrated ceiling is ~$0.4B (range $0.08–1.2B) against a claimed planning TAM of ~$2.0B. The ~20× gap to the claimed $650M SAM appears only if ≤8% of serviceable organizations ever pay, and falls below 5× at ≥32%. Break-even is a knife-edge (386–604 accounts) that the base case straddles rather than misses. Both are scenarios, not measurements — but neither supports the plan as written.

None of these kills the company. Together they mean the package is **not safe to build from**: it specifies a product whose headline claim is contestable, whose snapshot contract is incomplete, whose evidence artifact is undefined at the trust boundary, and whose financial plan rests on an unvalidated price point that is 3–10× the established substitutes.

**Recommendation: `PROCEED WITH CONDITIONS`** — validation-only, with five CRITICAL issues closed before any product code. See §9 and `08-recommended-decisions.md`.

---

## 2. What the package gets right

Adversarial review must not manufacture doubt where evidence is solid. These survived:

| Claim | Status | Evidence |
|---|---|---|
| GitHub Actions artifacts/logs default to 90-day retention | **CONFIRMED** | GitHub docs: default 90 days; configurable 1–90 (public) / 1–400 (private). `RT-071` |
| GitLab instance backup excludes object storage, Redis/Sidekiq, and `/etc/gitlab` config | **CONFIRMED** verbatim | GitLab "Data not included in a backup" lists exactly these. `RT-070` |
| Backup is defined industry-wide as copying data, not verifying recovery | **CONFIRMED** | GitHub backup docs distinguish "data to restore"; GitLab backup doc is a copy procedure with no restore drill |
| Artifact expiry is a real, recurring failure mode | **CONFIRMED** | 90-day default retention above; `left-pad`/`stylus` removal incidents cited in `docs/product-discovery/01` |
| The receipt test vector is cryptographically correct | **CONFIRMED — verified by execution** | Recomputed SHA-256 of the canonical body = `ff9bb8f2…32d8` (matches); derived Ed25519 public key from seed `11…11` = `d04ab2…8737` (matches); signature verifies over the exact canonical bytes (true). `RT-006` |
| The existing `canonicalize()` is JCS-compatible | **PARTIALLY CONFIRMED** | `packages/shared/src/index.ts:79` sorts keys with default UTF-16 ordering and uses `JSON.stringify` for numbers, which matches JCS's ECMAScript shortest round-trip rule. It does **not** implement the JCS rejection of `-0` (it emits `0` via `JSON.stringify`, which is correct) or the I-JSON duplicate-key rule. Close enough to be a credible base; not a certified JCS implementation. |
| Verification in customer CI avoids capex and a multi-tenant execution platform | **CONFIRMED** | Architecturally sound and the single best decision in the package (ADR-0003) |
| Customer-owned storage is the right default for a portability promise | **CONFIRMED** (design), **UNSUPPORTED** (demand) | E6 is proposed, not run. ADR-0004's own reversal condition concedes this. |
| No network effects; no moat at MVP | **CONFIRMED and commendably honest** | `03-usp-and-moat.md` §3. This candour should be preserved, not softened in fundraising material. |
| LLMs must not decide PASS/FAIL or sign | **CONFIRMED as principle** | ADR-0007. Correct, and rarer than it should be. |

**Note on the crypto vector:** this is the only claim in the package that was independently *executed* rather than read. It passed. That is worth stating plainly, because it establishes that the trust primitives are real even though the receipt *product* surface is not.

---

## 3. The five strategic directions, re-scored against new evidence

The brief requires re-evaluating A–E. The package's original scoring (`docs/product-strategy/01-strategic-options.md`) gave B=83, D=81, C=71, A=62, E=63, F=47. Those scores were assigned before the competitor evidence in `02-market-and-competitor-audit.md` existed. Re-scored:

| Direction | Original | Revised | Why it moved |
|---|---:|---:|---|
| **A. Software Continuity & Recovery Assurance** (as currently specified: scheduled build+smoke drill with signed receipt) | 83 | **64** | Differentiation collapses from "no incumbent" to "adjacent to five shipping products"; willingness-to-pay is unproven and anchored low by $10–18/mo backup tools; the verification object (build) is real but narrow. |
| **B. AI-Native Software Continuity** (checkpoints for agent work) | 81 | **58** | Frequency is genuinely higher, but the specified snapshot mechanism **cannot capture the state the job is about** (uncommitted/untracked agent work). The thesis is unserved by its own architecture. Distribution via MCP is real. |
| **C. Software State Preservation & Transfer Infrastructure** (portable, verifiable handover packages) | 71 | **72** | Moves *up* relative to the others: it has a concrete buyer with a contractual trigger (agency handover, contractor departure, M&A/technical due diligence), does not require a recurring schedule to be valuable, and is genuinely unserved by backup vendors. Still a services-shaped market. |
| **D. Agent-operable Software Recovery Infrastructure** (the recovery engine as a tool agents call) | 81 | **61** | Same defect as B at the capture layer; plus the buyer is unclear and no agent platform has shown willingness to pay for a third-party recovery tool. |
| **E. Original permanent distribution & hosting** (v1: Arweave/FlashNS) | 47 | **41** | Confirmed dead as a product. 95 KB/asset and ~10 MiB lifetime free allowance versus free GitHub Pages/Cloudflare Pages; public-by-construction excludes commercial code. ADR-0001 is correct and should stand. |

**What this re-scoring means.** The package chose "B as the category, D as the operating model" and treated them as additive. The evidence does not support additivity: **the capture layer that both depend on is the weakest part of the design.** Direction A is the only one whose MVP mechanism (build + smoke in CI) actually works today, and it is also the one with the weakest differentiation.

The honest strategic read: **A is a real product with a modest market; B/D are a bigger idea blocked by an unsolved engineering problem (working-tree and agent-state capture); C is the best risk-adjusted wedge because it monetizes a discrete, budgeted event rather than an insurance-like subscription.**

The package should not expand scope to make the vision sound bigger. If anything it should shrink it.

---

## 4. Is the differentiation defensible?

The package claims four moats: recipe corpus (M1), receipt history/trust (M2), workflow embedding (M3), structural neutrality (M4). Assessed against the new competitor set:

| Moat | Verdict | Reasoning |
|---|---|---|
| **M1 restore-recipe corpus** | **PARTIALLY CONFIRMED, but slow** | Real: per-stack breakage knowledge (native deps, service ordering, env shape) is genuinely hard to synthesise. But GitProtect, Rewind and Cloudback are accumulating *repository* restore knowledge at 10–50× the customer count and 1/5 the price. Your corpus must be about *build* failures, not *repository* failures, or it will be out-competed on volume. |
| **M2 receipt history/trust** | **UNSUPPORTED** | Requires third parties to accept the receipt. No auditor, agency or procurement process was contacted. The receipt format is also not adopted by anyone, and Adobe/in-toto/Sigstore already occupy the "evidence" slot for free. A receipt that nobody outside Permahub verifies is a database row with a signature. |
| **M3 workflow embedding** | **CONFIRMED but shallow** | A weekly CI job is trivially removable — delete one workflow file. Switching cost requires the *history* to be referenced elsewhere (handover docs, audits), which is M2. |
| **M4 cross-provider neutrality** | **CONFIRMED as structural, NOT exclusive** | True that platforms are disincentivised to make exit easy. But "your code in your own S3 bucket" is a configuration, not a moat; GitProtect and Cloudback both offer BYO storage today. |

**Net:** no moat at MVP (the package says this, correctly). At 12 months, only M1 is plausibly real, and only if the corpus is about *build reconstruction* rather than repository restore. **The package's own defensibility thesis is the weakest part of its strategy and should not be used to justify a longer build.**

The one genuinely under-claimed asset: **the offline, executable verifier plus a frozen, published schema.** If a third party can verify a receipt without Permahub's servers — and the vector proves they can — that is a stronger trust story than the package makes of it. It is a *standards* play, not a moat, but it is the most credible differentiator available and is currently buried as P1.

---

## 5. The strategic blind spots

### 5.1 The package solved the wrong capture problem
The stated primary job is "return the project to a known-good buildable state" (J1). But the highest-frequency, fastest-growing job in the package's own research is J2 — *"an agent or teammate changed a lot of code quickly; give me a checkpoint I trust"* — backed by 47% agent-written code. Git bundle cannot serve J2. The product is therefore architected for its second-best job and marketed on its best one.

### 5.2 The package mistook "no product does exactly this" for "no one serves this job"
Buyers do not buy categories; they buy outcomes and they satisfice. A CTO with GitProtect at $18/mo, weekly GitHub Actions artifacts retained 400 days, and a README has already solved ~60% of the perceived problem at ~1/3 the price. The package's competitive analysis correctly notes "doing nothing" is the main competitor but never prices the *satisficing* bundle.

### 5.3 The package under-weighted the cost of a FAIL
A verification product's core experience is failure. For a 2–20 person team, a weekly red build in a *separate* tool that does not block deploys is a nag, and nagging products churn. The package treats FAIL as value ("you found out before your customer did") but never tests whether teams act on it or mute it. This is the single most likely retention killer and it is not in the validation plan.

### 5.4 The package assumed the receipt is the product
The receipt is the *artifact*. The product is the weekly habit. If the habit does not form, the receipt is worthless and the business is a one-time audit. The roadmap sequences the artifact first and the habit (scheduling, alerts, drift) second — the correct build order for engineering, the wrong order for validating the business. Scheduling should be validated before the receipt schema is frozen, because a frozen schema is a permanent commitment to a workflow nobody has used.

### 5.5 The package is internally inconsistent about whether the strategy is decided
`FINAL-STRATEGIC-DECISION.md` says "Recommendation, conditional on validation gates G1–G5" and "MEDIUM-LOW" confidence — correct. But `ROADMAP.md`, `IMPLEMENTATION-PLAN.md`, `RELEASE-PLAN.md` and `ENGINEERING-BACKLOG.md` specify 96 P0 engineering days, dated milestones and a 25-account private beta as if the gates had passed. A reader implementing from these documents will build first and validate never. This is the most dangerous inconsistency in the package (`RT-014`).

---

## 6. What the strongest actual USP is

Not the one in the documents. The defensible residue, stated so it survives the competitor evidence:

> **Permahub rebuilds a project from a portable snapshot in a clean environment and produces machine-checkable evidence that a third party can verify offline, without an account, forever — across Git hosts, clouds and CI vendors.**

Three words carry the weight, and they must all be present in the claim:
- **rebuild** (not "restore a repository" — GitProtect and Rewind restore repositories; they do not re-run the build);
- **third party / offline** (not "signed" — a signature nobody can check independently is theatre; the open verifier is the actual differentiator);
- **across providers** (not "permanent" — permanence is a storage property and legally hazardous).

Everything else in the current marketing — "proves recovery", "complete buildable state", "software continuity", "the only tool" — is either unprovable, contestable, or a category nobody searches for.

**Test the USP this way:** show a CTO a GitProtect invoice ($18/mo) and a Permahub receipt. If they cannot articulate why the receipt is different *and worth 3×*, the positioning has failed, regardless of what the interview script says.

---

## 7. What the realistic moat is

Not a moat in the venture sense. The realistic defensibility, in order:

1. **A build-reconstruction corpus** keyed to *failure signatures* (not repos): "`sharp` needs libvips", "poetry lockfile resolved against a yanked version", "postgres 15 image changed `initdb` locale", "pnpm `--frozen-lockfile` fails on optional deps". This is genuinely hard to synthesise and compounds with every FAIL. It is the only asset in the plan that gets better with use.
2. **The open receipt schema + verifier as a de facto interchange format**, if and only if at least one agency and one auditor actually use it. Standards adoption is the only non-linear outcome available and it is cheap to attempt: publish, get three external verifications, stop.
3. **Handover embedding** (direction C): once an agency's client deliverables contain a Permahub export, the switching cost is contractual and reputational, not technical. This is stronger than "workflow embedding" because it leaves the building.

Everything else (storage, cryptography, provider abstraction, "AI-native") is copyable in a quarter and should not be presented to investors as defensibility.

---

## 8. Does the market have a recognised buyer, budget and recurring purchasing trigger?

| Element | Verdict | Evidence |
|---|---|---|
| **Recognised buyer** | **PARTIALLY CONFIRMED** | The buyer role (technical founder/CTO, agency technical director) is identifiable and reachable. But "recovery/continuity" is not a line item they own; it is a property they *assume* their existing tools provide. The package's own research found "doing nothing" is the most common behaviour. |
| **Budget** | **PARTIALLY CONFIRMED — but at the wrong price** | Budget clearly exists for backup/DR (Veeam, Rubrik, Commvault) and for repository backup ($9.60–$50/mo: Cloudback, BackupLABS, GitProtect). The question is not *whether* money exists but whether a **$49–$199/mo** project-continuity line can be carved out of budgets already anchored at $10–$18/mo for "backup that restores". No evidence supports that. |
| **Recurring trigger** | **UNSUPPORTED — this is the fatal unknown** | There is no recurring purchasing trigger in the evidence. Backup products are bought on a compliance/incident trigger and renewed on inertia; verification frequency is a *vendor* construct. The package asserts a weekly cadence creates recurring value but never tests whether teams act on weekly results. Without an external forcing function (audit requirement, client contract clause, cyber-insurance condition, M&A diligence), this is a one-time purchase with a subscription wrapper. |
| **External forcing functions that could create recurrence** | **UNKNOWN, worth testing** | Plausible: (a) client contracts requiring handover evidence, (b) cyber-insurance questionnaires asking for tested recovery, (c) EU CRA / procurement evidence requirements, (d) SOC 2 / ISO 27001 evidence requests. None were researched. *This is the highest-leverage unexamined question in the entire package* — a real forcing function converts an insurance sale into a compliance subscription, which is the only version of this business with durable retention. |

**Conclusion:** the market has a buyer and a budget, but not (on current evidence) a recurring trigger. The package's churn thesis depends entirely on a behaviour change it has not validated.

---

## 9. The one thing the package must stop doing

It must stop asserting verification as proof of recovery. Every downstream artefact — the receipt schema's `result: "pass"`, the green "Verified" badge, the "proves recovery" headline, the `limitations` array that is honoured in the schema and ignored in the marketing — inherits that overclaim. One false PASS shown to a client, or one "verified" project that fails to run, destroys the only asset that matters (trust) faster than any competitor can.

The product can honestly say: *"the declared build and checks completed successfully, in this environment, at this time, from this exact snapshot; here is the evidence and here is what it does not cover."* That is a weaker sentence than the current marketing and a far stronger product.

---

## 10. Founder-level answers

1. **Is the current strategy worth pursuing?** Yes, with conditions — but not as specified. The job is real and unserved at the *build* layer; the market is small; the differentiation is narrow; the pricing is wrong; the capture layer is incomplete; the trust model is undefined. Pursue validation, not implementation.
2. **Strongest actual USP?** Rebuild (not repository restore) from a portable snapshot, with evidence any third party can verify offline, across Git hosts, clouds and CI vendors.
3. **Realistic moat?** A build-failure signature corpus, plus — only if three external parties adopt it — the open receipt/verifier as an interchange format. No network effects. No data moat without consent.
4. **Correct MVP?** One stack, one CI, `snapshot → verify → receipt → restore`, with an *explicit, honest* snapshot-completeness report and an offline verifier shipped in the same release. No scheduling, no billing, no web console, no MCP, no managed storage, no enterprise.
5. **What should be removed?** "Complete buildable state"; "the only tool"; "proves recovery"; the agent-checkpoint thesis from the MVP; the market-sizing model; the $49/$199 price assumption; Arweave anchoring; the 18-month roadmap; the web console and MCP from MVP; the claim that a PASS implies the software runs.
6. **What must be redesigned?** The snapshot completeness contract (working tree, LFS, submodules, ignored artifacts); the receipt trust model (key custody, issuer semantics, rotation/revocation, freshness); the verification capability model (L1–L6); the pricing and packaging; the validation plan (add satisficing-bundle and FAIL-response tests).
7. **Minimum customer validation?** 20 interviews with a *pricing confrontation* (show the GitProtect/Cloudback invoice), 8 paid concierge rebuilds at $250–500, a 10-user time-to-first-receipt trial, and — new — a **4-week passive-usage test** measuring whether a weekly FAIL changes behaviour. Plus one paid pilot of direction C (handover package) to test the discrete-event buyer.
8. **Ready for implementation?** **No.** Five CRITICAL issues (`RT-001`–`RT-005`) invalidate the specification as written; no primary research exists (`RT-008`); the repository contains none of the new product (3,039 LOC of the retired hosting product, zero snapshot/verify/restore/receipt code, no `schemas/` directory).

**Final recommendation: `PROCEED WITH CONDITIONS`.** Conditions in `08-recommended-decisions.md` §7. If G1 (pain) and G2 (willingness to pay) fail, the correct next move is **REPOSITION** to direction C (handover/transfer), not a pivot to agents. If the receipt cannot be made honest, **STOP**.
