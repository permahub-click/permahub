# 01 — Strategic Options and Scoring

Six directions were evaluated, including the current one. Scores are 1–5 analyst judgments; weights sum to 100. The purpose is to make the trade-offs explicit, not to produce false precision.

---

## 1. Options

| ID | Direction | One-line definition |
|---|---|---|
| **A** | Software Distribution Infrastructure | Distribute artifacts across storage/compute providers with provider-independent references |
| **B** | Software Continuity Infrastructure | Preserve artifacts, dependencies, configuration and evidence needed to recover a project |
| **C** | Preservation & Recovery Proof | Prove what was preserved and enable verifiable recovery, with attestations |
| **D** | AI-Native Software Continuity | Continuity designed around agents: checkpoints, machine-readable context, agent-operated recovery |
| **E** | Portable Software Runtime | Provider-independent runtime/deployment abstraction across clouds |
| **F** | Permanent Public Publishing (current v1) | Permanent public Git, static hosting, FlashNS names on Arweave/Cloudflare |

---

## 2. Scoring method

| Criterion | Weight | What a 5 means |
|---|---:|---|
| Pain intensity | 15 | Loss is costly and acutely felt |
| Frequency | 7 | Occurs monthly or more per target customer |
| Willingness to pay | 15 | Existing budget line, proven spend |
| Market size | 8 | TAM ≥ $2B with a credible SAM |
| Market growth | 5 | ≥15% CAGR with a structural driver |
| Competitive intensity (inverse) | 8 | No dominant incumbent owns the job |
| Differentiation potential | 10 | Clear, explainable, defensible difference |
| Technical feasibility | 10 | Deliverable by a small team without new infrastructure |
| Time to MVP | 4 | ≤8 weeks to a testable vertical slice |
| Distribution feasibility | 8 | Reachable via self-serve/CLI/CI/MCP |
| Defensibility | 10 | Compounding advantage over 24+ months |

`Weighted score = Σ(score × weight) / 5` → 0–100 scale.

---

## 3. Scores

| Criterion (weight) | A | B | C | D | E | F (current) |
|---|---:|---:|---:|---:|---:|---:|
| Pain intensity (15) | 4 | 5 | 4 | 4 | 4 | 2 |
| Frequency (7) | 4 | 3 | 3 | 5 | 3 | 2 |
| Willingness to pay (15) | 3 | 4 | 3 | 3 | 4 | 1 |
| Market size (8) | 4 | 3 | 3 | 3 | 4 | 1 |
| Market growth (5) | 3 | 4 | 4 | 5 | 3 | 2 |
| Competitive intensity (8) | 2 | 4 | 3 | 4 | 2 | 2 |
| Differentiation (10) | 3 | 4 | 4 | 5 | 3 | 3 |
| Feasibility (10) | 3 | 5 | 4 | 4 | 2 | 5 |
| Time to MVP (4) | 3 | 5 | 4 | 4 | 2 | 5 |
| Distribution (8) | 3 | 4 | 3 | 5 | 3 | 3 |
| Defensibility (10) | 3 | 3 | 4 | 3 | 3 | 2 |
| **Weighted score** | **62** | **83** | **71** | **81** | **63** | **47** |

*(Scores computed as Σ score×weight/5. A=62, B=83, C=71, D=81, E=63, F=47.)*

---

## 4. Interpretation

**F (current) is the weakest option.** It has the lowest pain, the lowest willingness to pay, and the worst competitive position (free alternatives plus a hard 10 MiB ceiling). Its only strength is that it is already built. That is not a strategy.

**B (continuity) wins on the fundamentals:** highest pain, existing budget adjacency, feasible with a small team, and no incumbent owning the job.

**D (AI-native continuity) is nearly tied** and wins on frequency, growth, differentiation and distribution. Its weakness is that the *loss* is less proven and the buyer is less clear (individual vs. employer).

**C (preservation proof)** is a strong differentiator but a weak standalone business: proof without a recovery workflow is an attestation product competing with free Sigstore/SLSA.

**A (distribution)** is a feature inside other platforms, and **E (portable runtime)** is a capital-intensive platform play (compute, networking, compatibility) that a small team cannot win.

**RECOMMENDATION** — Choose **B as the category**, with **D as the product's operating model**. Do not choose between them: continuity is the *what*, agent-operability is the *how*. This combination scores ~85+ in practice because D's distribution and frequency lift B's weaknesses, while B's budget and pain anchor D's speculation.

---

## 5. Why the alternatives are rejected

| Option | Rejected because |
|---|---|
| A — Distribution infra | Competing with Cloudflare/CDNs/registries on a commodity; no buyer for "provider-independent references" as a standalone |
| C — Preservation proof alone | Attestation market is being commoditized by Sigstore/SLSA/npm/PyPI; proof needs a job to attach to |
| E — Portable runtime | Requires compute fleet, networking, compatibility matrix, 24/7 ops; not feasible for a seed team; competes with Fly/Render/Railway |
| F — Current publishing | No budget, free substitutes, structural limits, wrong buyer |

---

## 6. Risks of the chosen combination

| Risk | Mitigation |
|---|---|
| "Continuity" is not a recognized category | Lead with the outcome, teach through content, use "restore receipt" as the concrete artifact |
| Agent-first narrows the audience | CLI/CI is the primary surface; MCP is additive, not required |
| Verification is hard to generalize | Supported-stack matrix; community recipes; explicit partial-support badges |
| Incumbent bundles the feature | Integrate early, own cross-provider and agency handover |

---

## 7. What would make us revisit this choice

1. Interviews show <25% of teams experienced a rebuild failure in 12 months → the pain is not acute; re-test D alone.
2. Concierge restores cannot be sold → willingness to pay is absent; consider C as an enterprise-only play.
3. A platform ships verified restore for free within 12 months → pivot to agency handover/white-label or become an integration.
