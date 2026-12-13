# Phase 5 · P3 changes and verification

The [final verification](final-verification.md) records execution and known failures. The [matrix](master-remediation-matrix.md) retains each individual finding.

| Scope | Change | Evidence |
|---|---|---|
| PH-GIT-006 | Managed public and signed refs use the current D1 default. A legacy client cannot set managed HEAD through a write. DO-only legacy behavior is preserved. | e00fc41, real Git with local D1, DO and a fake uploader |
| PH-GIT-007 | New repositories accept 1–63 lowercase ASCII letters, digits and internal hyphens. The API, dashboard and helper use a shared corpus. | 2106af4, f97e58f, Rust and TypeScript tests |
| PH-DOC-001 | README identifies the storage provider and Devnet scope. | 68e1acb, [capabilities](../../CAPABILITIES.md) |
| PH-DOC-002 | Historical status and verification documents link to the current inventory. | 68e1acb, landing build and navigation tests |
| PH-DOC-003 | Lifetime attribution is distinct from rollback retention. | 890079a, SQLite policy comparison |
| PH-SEC-008 | Pin five actions, restrict permissions and check workflows. | d06d8ac, [update procedure](../../DEVELOPMENT.md) |
| PH-SEC-009 | Generate the lockfile inventory and check freshness in CI. | 854caac, [SBOM](sbom.cdx.json). Advisory disposition remains open. |

## Additional regression

The first Chromium pass exposed an AppForge edit arriving before draft hydration completed. Commits 391ccc0 and 14b7a98 gate editing during hydration, distinguish a failed refresh of the same draft from a newly selected resource, and keep save and publish disabled until recovery. A delayed Worker request exercises the race. The malformed-read fixture checks unsaved fields across failures and successful recovery.

The [historical corpus](historical-bug-corpus.md) records generated examples. The [benchmark report](performance-results.md) includes the all-unique chunk case where deduplication adds cost. [Remaining risks](remaining-risks.md) explains why production is blocked.

A subsequent full run exposed a separate workspace handle race. Project selection aborted a pending workspace owner read and left the form waiting indefinitely. Commit 275ee5d gives the read its own cancellation signal. Disconnect and workspace reload cancel it. A late response must still match the client and selected workspace. The Git URL test delays the actual permission query across project selection and checks the owner state before continuing.
