# 03 — User Journeys and Pain-Point Mapping

The journey model is `CREATE → BUILD → STORE → DISTRIBUTE → DEPLOY → MAINTAIN → RECOVER`. For each stage: what the user does, where state is lost, what evidence documents the risk, and how valuable an intervention would be. Scores are analyst judgments (`INFERENCE`) on 1–5.

---

## 1. Lifecycle map

```mermaid
flowchart LR
  C[CREATE<br/>code, prompts, decisions] --> B[BUILD<br/>deps, toolchain, env]
  B --> S[STORE<br/>git, artifacts, images]
  S --> D[DISTRIBUTE<br/>registry, CDN, package]
  D --> P[DEPLOY<br/>config, secrets, infra]
  P --> M[MAINTAIN<br/>patches, migrations]
  M --> R[RECOVER<br/>rebuild, restore, rollback]
  R -.->|drift, regret| C
  C -.lost.-> X1[Uncommitted agent work]
  B -.lost.-> X2[Lockfile/build recipe]
  S -.expires.-> X3[CI artifacts 90d]
  D -.removed.-> X4[Registry takedown]
  P -.sprawl.-> X5[Env vars, infra state]
  M -.leaves.-> X6[Tribal knowledge]
  R -.untested.-> X7[No restore drill]
```

**FACT** — Every "lost" arrow corresponds to a documented mechanism: GitHub Actions 90-day artifact retention and small storage quotas; GitLab backups excluding object storage and configuration; npm package removals; Heroku deleting free databases and inactive accounts.

---

## 2. Stage-by-stage analysis

| Stage | User activity | What is lost / at risk | Evidence | Intervention value |
|---|---|---|---|---|
| CREATE | Write code, prompt agents, make design decisions | Uncommitted work; rationale; prompt context; agent session state | 47% of code agent-written (JetBrains 2026); agents take external actions (AISI) | 3 — real but diffuse; Git covers files |
| BUILD | Resolve deps, compile, bundle | Exact toolchain, lockfile resolution, build flags, native deps | Reproducible-build literature; CI image drift | **5** — the build recipe is the least preserved, most needed asset |
| STORE | Push Git, upload artifacts, push images | Large objects, LFS, registry retention, storage quotas | GitHub 500 MB artifact storage on Free; GitLab 10 GiB repo+LFS limit | 3 — storage is commoditized |
| DISTRIBUTE | Publish packages/images/CDN | Registry availability; signed provenance | npm `stylus` removal; left-pad; npm provenance GA | 4 — provenance is becoming table stakes |
| DEPLOY | Configure env, infra, DNS, secrets | Env var *values* and *names*, infra config, DNS, provider settings | GitLab backup excludes config; Elastic incident removed repo access | **5** — deployment context is where "it worked yesterday" lives |
| MAINTAIN | Patch, migrate, rotate | Migration state, runbooks, ownership | Tribal knowledge; contractor churn (inferred) | 4 |
| RECOVER | Rebuild, restore, roll back | **Everything above, plus the knowledge of whether it works** | Backup tools copy data; drills are manual; no standard receipt | **5 — the largest gap and the purchase trigger** |

**RECOMMENDATION** — Build the product around **BUILD → RECOVER** (the two 5s), not around STORE (commoditized) or DISTRIBUTE (standards are free). This is a direct challenge to the current product, which is almost entirely a STORE/DISTRIBUTE play.

---

## 3. Journey A — Current Permahub v1 (as built)

Entry: developer reads landing page, wants a permanent public site.

| Step | User action | System response | Friction observed |
|---|---|---|---|
| 1 | Clone repo, `bun install`, run `install-local.sh` | Builds CLI + Rust helper into `~/.local/bin` | Requires Bun, Rust/Cargo, OS build tools — heavy for a "simple" product |
| 2 | `permahub init` | Creates `~/.permahub/key.json` and `upload-key.json`, mode 0600, prints `ed25519:…` | Two keys; no recovery phrase; no backup guidance in-product |
| 3 | `permahub deploy ./dist --project my-site` | Uploads every file to Turbo, builds manifest, signs deployment | **Fails if any file ≥95,000 bytes**; **fails at ~10 MiB lifetime**; content is public before registration |
| 4 | Receive `https://my-site.permahub.click` + manifest ID | Serves via Worker | Works for small static sites |
| 5 | `permahub flashns link myapp.bernie --manifest <id>` | Registers domain record | Custom TLD only resolves via local resolver proxy; cloud alias is `myapp--bernie.permahub.click` |
| 6 | Later: update site | New deployment; previous remains addressable by manifest | No diff, no verification status, no expiry warning beyond 410 |
| 7 | Disaster: laptop lost | Keys gone; identity unrecoverable | No account recovery; repos still readable but unwritable |

**Journey verdict:** functional for a demo, hostile for a commercial user. The first-value moment (a live URL) is genuine; the second-value moment (updating safely, recovering, proving) does not exist.

---

## 4. Journey B — Proposed "verified continuity" flow (the product to validate)

| Step | User intent | System response | Loading | Success | Failure / recovery |
|---|---|---|---|---|---|
| 1 | Connect a project | Detect stack, lockfiles, build command, env **names**, deployment target; show a manifest for confirmation | <10 s local scan | Manifest shown, nothing uploaded | Unsupported stack → explicit "supported / partial" badge, no silent guess |
| 2 | Take a snapshot | Create content-addressed bundle (git bundle + lockfiles + recipe + env schema + deploy config), store to chosen backend | Progress by phase; resumable | Snapshot ID + digest + size | Upload failure → retry idempotently; partial bundle never marked complete |
| 3 | Verify it restores | Run restore drill in a clean environment (customer CI first), rebuild, run smoke checks | Live log stream; bounded timeout | **Restore Receipt**: PASS, duration, tool versions, digests, signature | FAIL → categorized reason (missing env, dependency, native lib), suggested fix, receipt stored as failure evidence |
| 4 | Schedule | Recurring verification (e.g. weekly, on release) | — | Trend of verified restores | Repeated failure → alert with diff from last pass |
| 5 | Recover for real | `permahub restore <snapshot>` into a target directory or fresh container | Step-by-step | Running project + receipt | Corrupt/missing object → integrity error before any overwrite |
| 6 | Hand over | Export a portable bundle + receipt + README for a client/contractor | — | Recipient restores without a Permahub account | Export must not require the service to exist |

**Entry points:** CLI, CI job, Git push hook, agent tool call. **The web UI is secondary** and exists to show status and receipts, not to be the primary workflow.

---

## 5. Critical moment analysis

| Moment | Why it decides adoption | Design implication |
|---|---|---|
| First snapshot | Proves the tool understands the project | Detect, don't interrogate; show what was captured and what was skipped |
| First **failed** verification | Determines trust | Failure must be specific and actionable, never "restore failed" |
| First real recovery | Creates the story | Measure and display time-to-restore |
| First handover export | Agency wedge | Must be self-contained and account-free |
| First bill | Tests value | Charge for verification cadence/history, not for storage bytes alone |

---

## 6. Pain ranking (what to solve first)

| Rank | Pain | Frequency | Cost when it hits | Underserved? | Build now? |
|---|---|---|---|---|---|
| 1 | "We cannot prove we can restore" | Continuous anxiety, rare event | Hours–days of outage; client trust | Yes — backup tools stop at copying | **Yes** |
| 2 | "Build recipe/environment is undocumented" | Every onboarding | Days | Partially (READMEs, IaC) | **Yes** |
| 3 | "Artifacts expired / package removed" | Occasional | Hours | Partially (registries, mirrors) | Partially |
| 4 | "Provider changed terms / deleted account" | Rare | Days | Yes | Via provider-neutral storage |
| 5 | "Agent lost context / rewrote too much" | Rising | Hours | Yes | Via checkpoints + MCP |
| 6 | "Public permanent hosting under 10 MiB" | — | — | No (free alternatives) | **No** |

---

## 7. Journey risks to design against

1. **Setup abandonment** — If the first snapshot needs a YAML file with 12 fields, most trials die. Mitigation: detection + a 3-field override.
2. **False confidence** — A PASS that only proves "files copied" is worse than no product. Mitigation: smoke checks must be user-defined and the receipt must state exactly what was verified.
3. **Verification cost shock** — Running full builds can be expensive. Mitigation: run in customer CI, cache layers, weekly default not hourly.
4. **Secret leakage through snapshots** — Env values must never be captured by default. Mitigation: names + schema only; explicit opt-in for encrypted values; scanner blocks known secret patterns.
5. **Restore overwrites live work** — Mitigation: restore into a new directory by default; destructive restore requires `--force` plus typed confirmation.
6. **Receipts that cannot be trusted** — Mitigation: sign with the customer key; publish the verification schema and verifier; do not claim third-party audit.

---

## 8. Success definition for the journey

A user should be able to go from "never heard of Permahub" to **"my project has a passing, signed restore receipt"** in under 15 minutes, without reading documentation beyond one command, and to **"I restored it for real"** in under 30 minutes on a supported stack. If either takes longer, the product is not ready for self-serve.
