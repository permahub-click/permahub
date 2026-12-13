# Residual risks · 2026-12-13

**NOT READY**

| Class | Evidence | Required before release |
|---|---|---|
| Confirmed configuration blocker | Local production preflight exited 1. Invalid or missing environment, D1 binding, Git limiter, maintenance cron, WorkOS client ID, callback, web origin and required API key declaration. | Release operator supplies a reviewed production profile. Repeat static preflight and independently confirm deployed bindings, secrets and cron delivery. |
| Environment blocked · PH-FUNC-001 | Static readiness reports six unavailable dependencies and three unconfigured policies. Live verification is false. | Obtain approved sandbox infrastructure and scoped operator access. Verify provider receipts, readback and recovery under the [provider evidence plan](provider-readiness.md). |
| Potential · PH-SEC-009 | Historical audit returned findings. The SBOM and installed inventory do not determine affected runtime paths. | Reconcile current dependency evidence and approved fixes. Validate compatibility and rerun regressions for each upgrade. |
| Unverified | No remote CI execution, production migration, provider latency measurement or real transaction. Chromium is the sole browser engine exercised here. | Check release artifacts and target environments separately. Apply migrations in order under the release process. |
| Product and operator review | Lifetime storage accrues across generations. Legacy names remain unchanged. Local thresholds cannot predict real workload pressure. | Confirm operational limits, support for legacy records, reconciliation ownership and any future data migration before changing policy. |

Individual limitations remain attached to the [finding rows](master-remediation-matrix.md). A local VERIFIED status does not clear the release blockers above.
