# 03 — Competitive Positioning

**Positioning statement (selected):**
> For small software teams and agencies who cannot prove they can rebuild what they shipped, **Permahub** is a continuity layer that captures a project's buildable state and verifies — on a schedule — that it restores, issuing a signed receipt. Unlike GitHub, artifact registries or backup tools, Permahub proves **recovery**, not just storage.

---

## 1. Positioning map

**Axis X:** artifact-centric (preserve what was built) → recovery-centric (prove it can be rebuilt and run).
**Axis Y:** single-provider / tied to one platform → provider-neutral / portable.

```mermaid
quadrantChart
  title Software preservation and recovery tools
  x-axis "Artifact-centric" --> "Recovery-centric"
  y-axis "Single provider" --> "Provider neutral"
  quadrant-1 "Portable recovery"
  quadrant-2 "Portable artifacts"
  quadrant-3 "Platform artifacts"
  quadrant-4 "Managed recovery"
  "GitHub": [0.25, 0.30]
  "GitLab": [0.32, 0.35]
  "JFrog": [0.30, 0.55]
  "Sonatype": [0.25, 0.50]
  "ArDrive": [0.10, 0.75]
  "IPFS pinning": [0.10, 0.80]
  "Veeam/Rubrik": [0.75, 0.45]
  "restic/borg": [0.45, 0.85]
  "Permahub target": [0.85, 0.90]
```

**White space:** the upper-right — *portable* and *recovery-centric*. Enterprise backup vendors are recovery-centric but infrastructure-bound and not portable at project level. Storage networks are portable but artifact-centric. Nobody occupies the corner.

**Caution:** white space can mean "no demand" as easily as "unserved". The quadrant is a hypothesis to validate, not proof of opportunity.

---

## 2. Head-to-head answers

### "Why not just use GitHub?"
GitHub is where the code lives and it is excellent at it. It does not answer: *what environment and configuration produced this release, can it be rebuilt today, and can I prove it?* Its artifacts expire in 90 days, its backups are data-level and user-run, and its attestations assert a build happened — not that a restore works. Permahub uses GitHub as the source of truth and adds the missing recovery evidence. If GitHub ships this, Permahub integrates or differentiates on cross-provider and handover.

### "Why not GitLab?"
GitLab's instance backup is an operator tool that explicitly excludes object storage, Redis and configuration. It is designed for self-managed platform admins, not for a six-person team asking "can we rebuild last month's release?" Different buyer, different job.

### "Why not JFrog or Nexus?"
They are registries: they preserve artifacts and metadata with excellent format coverage. They do not capture a project's build recipe or verify a rebuild. Permahub should store bundles *in* the customer's registry or bucket rather than compete with it.

### "Why not S3/R2 plus a script?"
That is a valid DIY solution and Permahub should support it as a storage backend. The script does not: detect what must be captured, capture environment names/schema, run a restore in a clean environment, validate smoke checks, produce a signed receipt, schedule re-verification, or alert on drift. The value is the workflow and the proof, not the bucket.

### "Why not combine Git + CI + an artifact registry + a backup tool?"
You can, and sophisticated teams do. The result is four tools, four retention policies and no single answer to "prove it restores". The integration cost and the absence of a receipt are the product.

### "Why not Arweave / IPFS / Filebase?"
They provide durable, content-addressed storage at commodity prices. They do not provide private data handling, environment capture, restore execution or evidence suitable for a customer or auditor. Permahub can use them as an optional **anchor** (hash + timestamp) without depending on them.

### "Why not Veeam/Rubrik?"
They protect infrastructure and data at enterprise scale, with mature recovery testing. They are not project-shaped, not self-serve, and not priced for a 6-person team. They are a future integration/acquisition audience, not an initial competitor.

---

## 3. What is genuinely hard to replicate

| Asset | Why it is hard | Time for a competitor |
|---|---|---|
| Restore recipes for real-world stacks | Requires accumulating failures across languages, package managers, native deps and services | 12–24 months of customer use |
| Receipt corpus + trust | Credibility compounds with every verified restore and every audit accepted | 18+ months |
| Workflow embedding in CI and agent loops | Once a team's pipeline depends on it, switching loses history and habits | 6–12 months per account |
| Cross-provider neutrality | Platforms are structurally disincentivized to make leaving easy | Structural, not technical |
| Open, verifiable receipt format | Becoming the interchange format creates ecosystem gravity | 12+ months if executed well |

## 4. What a competitor can copy in six months

- CLI snapshot/restore for a single stack.
- An MCP server.
- A dashboard showing "last verified".
- Storage in R2/S3 with content addressing.
- A "receipt" JSON document (the format is easy; the *executed* trust is not).

**INFERENCE** — The defensible part is not the code; it is the **library of what actually breaks** and the **trust in the verification**. Plan the product so that every customer interaction deposits into both.

---

## 5. Messaging hierarchy

| Layer | Message | Proof |
|---|---|---|
| Category | "Software continuity" | Not backup, not hosting |
| Promise | "Know — and prove — that you can rebuild." | Signed restore receipt |
| Mechanism | "Snapshot the buildable state; verify it in a clean run." | CLI + CI drill |
| Differentiation | "Portable by design; verified by execution." | Provider-neutral bundle, open verifier |
| Objection handler | "Works with GitHub, your bucket, and your CI." | Integrations |

**Words to avoid:** permanent, immutable, decentralized, web3, sovereign, trustless, forever. They signal the old positioning, attract the wrong users, and invite legal scrutiny of durability claims.

---

## 6. Partnership strategy

| Partner type | Offer | Why they engage |
|---|---|---|
| GitHub/GitLab | Action/app that adds restore verification | Fills a gap they deprioritize; increases repo value |
| Cloudflare / AWS | Reference architecture for BYO bucket | Drives storage consumption |
| Agencies | White-label handover packages | Billable deliverable, client retention |
| Agent platforms | MCP tool for checkpoints | Improves agent reliability narrative |
| Backup vendors | Verification engine | They need project semantics; Permahub needs enterprise trust |
| Standards bodies | Open receipt schema aligned with in-toto/SLSA | Credibility and interoperability |

---

## 7. Positioning risks

1. **Category ambiguity** — "continuity" is not a search term buyers use. Mitigation: lead with the outcome ("prove you can restore") and teach the category through content.
2. **Overclaiming verification** — if a receipt says PASS but the app is broken, trust collapses. Mitigation: define exactly what is verified, require user-defined smoke checks, publish limitations.
3. **Being seen as backup** — invites comparison to $7.50/month tools. Mitigation: price on verification cadence and evidence, not bytes; emphasize "tested", not "stored".
4. **Platform retaliation** — GitHub could restrict marketplace placement. Mitigation: CLI-first, no hard dependency on any one marketplace.
