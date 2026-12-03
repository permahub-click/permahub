# 02 — Feature Comparison Matrix

**Legend:** YES = documented and available · PARTIAL = available with material limits or only in higher tiers · NO = documented as absent · UNKNOWN = not found in public documentation (not proof of absence).
**Column set:** products chosen because they represent a budget or a substitute, not because they are all direct competitors.
**Date:** 2026-12-02. The "Permahub target" column reflects ADR-0010–0014 (Proposed); the "Permahub v1" column is a historical description of the shipping product and is not updated.

---

## 1. Matrix

| Capability | GitHub | GitLab | JFrog | Sonatype | Veeam/Rubrik | ArDrive/Arweave | IPFS pinning (Pinata/Filebase) | Permahub v1 | Permahub target |
|---|---|---|---|---|---|---|---|---|---|
| Git hosting / source control | YES | YES | NO | NO | NO | NO | NO | PARTIAL (push/fetch, no PRs) | NO (integrate) |
| Private repositories | YES (free, unlimited) | YES | YES | YES | n/a | NO | NO | **NO** | YES |
| Artifact/package registry | YES (Packages) | YES | YES | YES | NO | NO | NO | NO | NO (integrate) |
| Build provenance / attestations | YES (artifact attestations) | PARTIAL | YES | PARTIAL | NO | NO | NO | NO | YES (SLSA-compatible, free) |
| Signing / transparency log | YES (via Sigstore) | PARTIAL | YES | PARTIAL | NO | NO | NO | NO | Integrate Sigstore |
| Automated repository backup | PARTIAL (mirror/API, user-run) | YES (instance-level, self-managed) | PARTIAL (replication) | PARTIAL | YES (infra) | NO (durability, not backup) | NO | NO | YES |
| **Environment / build-recipe capture** | NO | NO | NO | NO | PARTIAL (VM/app-aware) | NO | NO | **NO** | **YES** |
| **Restore drill (executed, automated)** | NO | NO (manual docs) | NO | NO | YES (enterprise, infra) | NO | NO | **NO** | **YES** |
| **Signed restore receipt** | NO | NO | PARTIAL (build attestation) | NO | PARTIAL (recovery reports) | NO | NO | **NO** | **YES** (explicit trust model) |
| Provider-neutral / portable bundle | PARTIAL (Git is portable) | PARTIAL | NO | NO | PARTIAL | PARTIAL (public data) | PARTIAL | **NO** (Turbo only) | YES |
| Per-project handover export | NO | NO | NO | NO | NO | NO | NO | NO | YES |
| Agent-operable interface (MCP/CLI/JSON) | PARTIAL (MCP for some surfaces) | PARTIAL | YES (agent/MCP features added 2026) | PARTIAL (MCP server) | UNKNOWN | NO | NO | PARTIAL (CLI only) | YES |
| Permanent public storage | NO | NO | NO | NO | NO | YES | YES | YES (≤95 KB/asset) | NO (deferred; transparency log if required) |
| Free tier suitable for a real project | YES | YES | NO ($150/mo) | PARTIAL (Community self-host) | NO | PARTIAL (pay-once, public) | YES (1–5 GB) | PARTIAL (~10 MiB lifetime) | YES (limited projects) |

---

## 2. Evidence for the load-bearing claims

| Claim | Evidence |
|---|---|
| GitHub private repos free and unlimited; Team $4/user/mo; 500 MB Packages on Free | https://github.com/pricing |
| GitHub Actions artifacts default 90 days; 500 MB artifact storage Free, 2 GB Team, 50 GB Enterprise Cloud | https://docs.github.com/en/actions/reference/limits ; retention doc |
| GitHub backup requires user-run mirror/API/third-party tools | https://docs.github.com/en/repositories/archiving-a-github-repository/backing-up-a-repository |
| GitLab Premium $29/user/mo; Free 10 GiB per project repo+LFS | https://about.gitlab.com/pricing ; https://docs.gitlab.com/user/storage_usage_quotas |
| GitLab instance backup excludes object storage, Redis, config | https://docs.gitlab.com/administration/backup_restore/backup_gitlab |
| JFrog Pro $150/mo (list), Enterprise X from $950/mo; 25 GB included, $1.25/GB tiers | https://jfrog.com/pricing |
| JFrog added MCP/agent artifact management and multi-agent support | https://jfrog.com/pricing (feature list, accessed 2026-12-02) |
| Sonatype Nexus Pro from $7,500/yr self-hosted; Cloud Pro from $1,950/yr + $1.10/GB | https://www.sonatype.com/products/pricing |
| Enterprise backup/DR software market and vendors | https://www.mordorintelligence.com/industry-reports/enterprise-backup-and-recovery-software-market |
| ArDrive pay-once; Turbo ~$44–55/GiB; <105 KiB free | https://ardrive.io/pricing ; https://turbo.ar.io/ ; https://docs.ar.io/sdks/ario-deploy/free-tier |
| Pinata $20/mo 1 TB; Filebase $7.50/mo 500 GB | https://pinata.cloud/pricing ; https://filebase.com/pricing/ |
| SLSA v1.2 approved; provenance format | https://slsa.dev/spec/latest |
| Sigstore/cosign underpins npm/PyPI/GitHub attestations | https://github.com/sigstore/cosign ; https://nesbitt.io/2026/10/30/signing-and-attestations-across-package-registries.html |
| Permahub v1 limits and behaviour | Repository `deef923`; https://permahub.click/ |

---

## 3. Reading the matrix

**Where Permahub can win**
1. **Environment + recipe capture** — every column is `NO` or `PARTIAL`. Nobody treats "how to rebuild" as a first-class object.
2. **Executed restore proof** — only enterprise backup vendors do recovery testing, and not at project granularity.
3. **Handover export** — unserved by every product listed.

**Where Permahub cannot win (and should not try)**
1. Git hosting, reviews, CI minutes — GitHub/GitLab are free and entrenched.
2. Artifact registries — JFrog/Sonatype have decades of format coverage; Permahub should store bundles in the customer's registry/bucket.
3. Signing/provenance — standards are free and already integrated into registries.
4. Permanent public storage — commodity, and Permahub v1's own implementation is capped.

**Where "PARTIAL" hides a trap**
- GitHub's attestations prove a build happened in a workflow; they do not prove the project can be rebuilt later. Do not let buyers conflate the two — that confusion is an opportunity for education-led sales.
- JFrog's agent features are registry-scoped; they do not restore environments.
- GitLab's instance backup is an operator tool for self-managed instances, not a per-project developer workflow.

---

## 4. Capability gaps to own (ordered by differentiation)

| Rank | Capability | Why it differentiates | Copy difficulty |
|---|---|---|---|
| 1 | Restore drill with signed receipt | Only executed proof answers the buyer's question | Medium (engineering + trust) |
| 2 | Environment/recipe manifest | Universal gap; becomes the portable object | Medium |
| 3 | Provider-neutral bundle + verifiable content identity | Turns vendor risk into a feature without owning storage or publishing hashes of private content | Low-medium |
| 4 | Handover export | Agency-specific, high willingness to pay | Low |
| 5 | Agent-operable continuity tools | Distribution into agent workflows | Low (but time-sensitive) |
| 6 | Stack recipe library | Compounds with every customer | High over time (data/ecosystem) |

---

## 5. Unknowns to resolve before relying on this matrix

1. Whether GitHub's roadmap includes project-level restore verification (no public signal found).
2. Veeam/Rubrik self-serve developer offerings (not found; may exist under different brands).
3. JFrog's environment-capture ambitions beyond artifact metadata.
4. Whether any YC/seed startup already sells "restore drills" under a different name (search coverage is incomplete).
5. Real enterprise pricing for GitLab Ultimate and Veeam (quote-only).
