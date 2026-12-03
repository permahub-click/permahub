# 00 — Summary (two-minute read)

**Verdict: `PROCEED WITH CONDITIONS`** — validation only. No product code until conditions C1–C5 in [`08-recommended-decisions.md`](08-recommended-decisions.md) §7 are closed and E1/E8/E2 pass.

**What was actually verified.** The receipt test vector reproduces: SHA-256 of the canonical body matches, the Ed25519 public key derives from the stated seed, and the signature verifies over the exact bytes. The crypto primitives are sound. The competitor claims and the repository's contents were checked directly; the repository holds 3,039 LOC of the retired hosting product and none of the new product.

## What holds up

- Verification executed in customer CI (ADR-0003) — the right call for a two-person team.
- No LLM in the critical path (ADR-0007) — correct and unusually disciplined.
- The gap is real but narrow: no reviewed product **rebuilds** a project from a portable snapshot and emits evidence a third party can verify offline.

## What fails

| # | Finding | Issue |
|---|---|---|
| 1 | "The only tool that proves a project restores" is false — GitProtect, Veeam SureBackup/Recovery Orchestrator, AWS Resilience Hub and Azure Chaos Studio already execute restore/recovery verification, several with scheduled pass/fail reports | RT-001 |
| 2 | "Complete buildable state" is untrue — `git bundle` misses staged, unstaged, untracked, LFS, submodule and ignored artifacts, and silently returns success | RT-002, RT-003 |
| 3 | The receipt's trust model is undefined (who signs, who can forge, how keys rotate), and the digest includes a ULID + timestamp so identical inputs never dedupe | RT-004, RT-043 |
| 4 | The verification state machine models a runner queue that ADR-0003 removed | RT-044 |
| 5 | "PASS" is reachable with zero behavioural checks, yet is marketed as proof of recovery | RT-005, RT-016 |

## The two numbers, honestly

Both are **unmeasured scenarios**, not measurements. No customer was contacted; every multiplier is invented.

**Market size.** The prior ~$650M SAM is an *unpenetrated* figure. Converting to organizations alone accounts for only **1.6×** (serviceable ceiling ≈ $407M). The remaining gap is a demand assumption: at 8% of serviceable orgs paying, the figure is $32.5M (≈20×); at 32% it is $130M (≈5×); at 100% it is $407M (1.6×). **So "20×" holds only if ≤8% of serviceable organizations ever pay, and it falls below 5× at ≥32%.** What is defensible without that assumption: the planning TAM is ~$0.4B (range $0.08–1.2B), not ~$2.0B.

**Break-even.** Accounts needed = $33k fixed ÷ (gross margin × ARPA), which spans **386 accounts** (90% GM, $95 ARPA) to **604** (78%, $70). The base-case ~450 accounts sits *inside* that band: at the package's own inputs it clears break-even with a $12/account surplus; at 82% GM and $80 ARPA it is about 12% short ($65.60 vs $73.33 of gross profit per account). **The sign flips at $89 ARPA or 91.7% GM.** So this is a knife-edge decided by unmeasured ARPA and support cost — not a structural failure, and not a comfortable plan. Cumulative burn to month 36 is ~$0.3–0.65M depending on ramp.

## Conditions (from `08` §7)

**Before code:** C1 claims rewritten (no "only", "complete", "proves"); C2 content-digest split; C3 snapshot completeness contract; C4 one declared receipt trust model; C5 market sizing and pricing re-based on scenarios.
**Before a paid plan:** C6 pain + differentiation at a differentiated price (E1+E8); C7 ≥4/8 concierge rebuilds convert (E2); C8 ≥5/10 teams act on an injected failure within 24 h (E9).
**Before any third-party trust claim:** C9 permissive-licence verifier with cross-language parity; C10 key history, revocation and CI binding.

## What not to do

Do not build the 18-month roadmap, the $49/$199 ladder as decided, the agent-checkpoint workflow, or any surface that says Permahub "proves recovery" or captures "complete" state.

## Read next

[01 strategy](01-strategic-red-team.md) · [02 market & competitors](02-market-and-competitor-audit.md) · [03 semantics](03-product-semantics-audit.md) · [04 state capture](04-git-and-state-capture-audit.md) · [05 receipt trust](05-receipt-trust-audit.md) · [06 consistency](06-specification-consistency-audit.md) · [07 business model](07-business-model-audit.md) · [08 decisions](08-recommended-decisions.md) · [09 issue register](09-issue-register.md)

**Fallback verdicts:** if pain is real but differentiated willingness to pay is not → **REPOSITION** to discrete handover/reconstruction engagements. If no third party will accept the evidence and nobody pays for a rebuild → **STOP**.
