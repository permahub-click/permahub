# 02 — Positioning

## 1. Category definition

**Software continuity** is the discipline of ensuring a software project can be rebuilt, run and handed over — and of proving it — independent of any single vendor, machine or person.

It sits between artifact management (which preserves what was built) and backup/DR (which preserves data), and it absorbs the evidence function that supply-chain tools provide. It is a *recovery* category, not a storage category.

**Why a new name is necessary:** "backup" implies copies and invites price comparison with $7.50/month storage. "Hosting" implies servers. "Continuity" names the outcome the buyer actually wants: the project keeps working, and the team can prove it.

---

## 2. Three positioning alternatives

### Alternative 1 — "Recovery assurance for small teams"
*"Know that you can rebuild before you have to."*
- Target: technical founders, 2–20 devs.
- Category: backup/recovery (borrowed budget).
- Strength: instantly understood; budget exists.
- Weakness: compared to cheap backup tools; sounds like insurance; no agent story.

### Alternative 2 — "The continuity layer for AI-era software"
*"Your agents move fast. Permahub makes sure you can always get back."*
- Target: AI-heavy developers and the teams around them.
- Category: AI developer infrastructure.
- Strength: timely, differentiated, strong distribution via MCP; rides a growing narrative.
- Weakness: narrower buyer; depends on agent adoption continuing; may read as a feature.

### Alternative 3 — "Portable, provable project continuity" **(SELECTED)**
*"Snapshot the buildable state. Verify the restore. Keep the receipt."*
- Target: small teams and agencies first; AI-heavy developers as the adoption vector.
- Category: software continuity (new, defined by outcome).
- Strength: names the concrete artifact (receipt), spans both audiences, supports enterprise expansion, avoids commodity comparisons.
- Weakness: requires category education; "continuity" alone is abstract, so the receipt must carry the message.

**Why 3 wins:** it keeps the durable, budget-backed job (recovery), uses the concrete artifact buyers can evaluate (a signed receipt), and leaves room for agent distribution without betting the company on it. Alternative 2 becomes the *campaign*, not the *category*.

---

## 3. Positioning statement

> **For small software teams and agencies who cannot prove they can rebuild what they shipped, Permahub is a continuity layer that captures a project's complete buildable state and verifies — on a schedule — that it restores, issuing a signed receipt. Unlike Git hosting, artifact registries or backup tools, Permahub proves recovery, not just storage.**

---

## 4. One-sentence description (for a developer, an investor and a customer)

**"Permahub takes a snapshot of everything needed to rebuild your project, then proves — with a signed receipt — that the snapshot actually restores."**

Investor variant: "Recovery assurance for software teams: continuous, verifiable restore testing with portable artifacts."

Customer variant: "Never find out your backup didn't work during an outage."

---

## 5. 30-second elevator pitch

"Most teams have backups. Almost none have tested them. When a deploy breaks, a laptop dies, a contractor leaves or a registry removes a package, they discover the build recipe lived in someone's head. Permahub captures the whole buildable state — source, dependencies, build recipe, environment shape, deployment config — stores it portably, and runs a real restore in a clean environment on a schedule. You get a signed receipt that says what was restored, how long it took, and what was verified. It works from the CLI, in CI, and from AI agents."

---

## 6. Positioning canvas

| Element | Content |
|---|---|
| **Target customer** | Technical founder/CTO of a 2–20 person product team; agency technical director; AI-heavy senior engineer |
| **Primary problem** | Cannot prove the project can be rebuilt/restored; recovery knowledge is tacit and untested |
| **Core promise** | Verified recovery, continuously, with evidence you can show |
| **Primary use case** | Scheduled restore verification of a production project + on-demand restore |
| **Secondary use cases** | Client/contractor handover; release evidence; agent checkpoints |
| **Differentiation** | Executed proof (not asserted), portable bundles, project-shaped (not infra-shaped), agent-operable |
| **Reasons to believe** | Open verifier; receipts signed by the customer's key; explicit pass criteria; real restore logs; standards-compatible attestations |
| **What it is not** | Not a Git host; not an artifact registry; not a CDN; not a permanent-storage network; not an enterprise backup suite |

---

## 7. Messaging by audience

| Audience | Lead message | Proof point |
|---|---|---|
| Founder/CTO | "You will find out your recovery plan is broken before a customer does." | Weekly drill + receipt trend |
| Agency director | "Hand over a project that the next developer can actually rebuild." | Account-free export + verified restore |
| AI-heavy engineer | "Checkpoint agent work with a restore you can trust." | CLI/MCP + machine-readable receipts |
| Platform engineer (later) | "Continuous, signed recovery evidence for audit." | Receipt schema + retention + integrations |

---

## 8. What we will stop saying

| Retire | Replace with |
|---|---|
| "Permanent storage" | "Portable, verified snapshots" |
| "Permanent Git" | "Works with your Git host" |
| "Sovereign identity" | "Keys you control; signed receipts" |
| "Decentralized" | "Provider-neutral" |
| "Custom TLDs / FlashNS" | (Removed from product messaging entirely) |
| "No monthly meter" | "Predictable pricing based on verification, not bytes" |

**Rationale:** the old vocabulary attracts hobbyists and web3 buyers, triggers durability/legal scrutiny, and obscures the recovery job.
