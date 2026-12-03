# ADR-0013 — Verification Is Dispatched and Observed, Not Queued

**Status:** Proposed
**Date:** 2026-12-03
**Supersedes:** ADR-0003 in part (the run-model consequences only; verification still executes in customer CI)
**Related:** ADR-0010 (receipt trust model), ADR-0014 (content identity)

## Context

ADR-0003 decided that verification executes in the **customer's CI**, not on a Permahub runner fleet, and that decision is correct: it is what makes the economics work and avoids building a multi-tenant execution platform.

The rest of the specification never accepted that decision. `STATE-MACHINES.md` §2 defines a worker queue: `queued → running` guarded by "runner capacity + valid token", `running → timed_out` when the elapsed time exceeds a budget, and "runner lost (no heartbeat 90 s) → failed". `DATA-MODEL.md` §2.9 stores `status in ('queued','running','passed','failed','timed_out','cancelled')` with `started_at`/`finished_at`. `ARCHITECTURE.md` §5 has the CLI post the receipt only *after* verification completes.

None of this is implementable when the executor is GitHub Actions. Permahub has no worker to claim a job, no capacity to check, no heartbeat to miss, and no ability to kill a run. The consequences cascade: "missed run detection" (PRD-FR-009) has no run to detect, alerts on `timed_out` can never fire, and the `stale` project status has no input.

There is a second, subtler defect. A control plane that "observes" a run it did not execute must not imply it *validated* the run. If `observed` is read as "Permahub checked it", the architecture recreates the notary illusion that ADR-0010 exists to remove.

## Problem

What is the authoritative lifecycle of a verification run when Permahub neither executes it nor can enforce anything about it?

## Options

1. **Keep the queue model and add hosted runners.** Directly contradicts ADR-0003 and imports the cost and security burden it avoided.
2. **Pure observation.** Permahub dispatches and records whatever arrives; absence is inferred from time.
3. **Poll the CI provider's API** for run status until it completes.
4. **Observation as the invariant, with optional provider callbacks and an optional poll fallback.**

## Decision

Option 4.

### Run states

| State | Meaning |
|---|---|
| `requested` | A verification was asked for (manual, schedule, agent, or post-snapshot) |
| `dispatched` | A CI run was started; `ci_run_id` and `dispatched_at` recorded |
| `observed` | A receipt arrived and its signature verified |
| `missed` | The expected window elapsed with no observation (an absence, not a failure) |
| `dispatch_failed` | The CI dispatch itself failed after retries |
| `cancelled` | Cancelled before dispatch |

`queued`, `running` and `timed_out` are removed. There is no control-plane `running` state because the control plane cannot observe execution in progress, only its results.

### Rules

- **R1 — `observed` means "a receipt arrived and verified", not "Permahub validated the run".** The control plane validates the signature and schema, not the execution. Any UI or API field implying otherwise is a defect, and the receipt's `trust_model` (ADR-0010) is the authoritative statement of what the run is worth.
- **R2 — Timeouts are CI-side and asserted in the receipt.** The workflow sets `timeout-minutes`; the receipt records `timeout_seconds` and `timed_out: true` when it fires. Permahub never terminates a run and must not claim to.
- **R3 — `missed` is derived, not reported.** `missed` is set when `now > dispatched_at + expected_window` with no `observed` receipt. It is cleared automatically if the receipt arrives late. It must never be presented as a verification failure.
- **R4 — Observation is idempotent by CI identity.** `UNIQUE (project_id, ci_run_id, run_attempt)`; a duplicate receipt updates nothing and returns the existing record.
- **R5 — Quotas and concurrency are enforced at dispatch**, not at claim. A dispatch is refused before a CI run starts.
- **R6 — Staleness replaces the heartbeat.** Project `stale` status is derived from the age of the last `observed` receipt versus the configured cadence. The 90-second heartbeat rule is deleted.
- **R7 — The control plane never stores a run duration it did not witness.** `started_at`/`finished_at` in the control plane mean `dispatched_at`/`observed_at`. Execution timing comes from the receipt.
- **R8 — A CI timeout is a receipt, not a run state.** When the workflow's timeout fires, the job emits a receipt with `outcome: failed`, `failure_category: timeout` and `timed_out: true`. Deleting `timed_out` from the run model does not delete it from the evidence.
- **R9 — Local verification and provider-side cancellation.** `executor: local` goes `requested → observed` with `observation_source: local` and never dispatches. If a dispatched run is cancelled at the provider, no receipt arrives and the run becomes `missed`; `cancelled` is reserved for cancellation before dispatch.

### Optional mechanisms (not invariants)

- **Provider callbacks** (`workflow_run` webhooks) improve timeliness: they move `dispatched → observed` faster and reduce false `missed` states.
- **Poll fallback** (`GET /repos/{owner}/{repo}/actions/runs/{id}`) is permitted for reconciliation, at a bounded rate, and is never the source of truth for the outcome.

## Rationale

- It is the only model consistent with ADR-0003. Everything else either rebuilds the runner fleet or builds a queue with nothing to queue.
- Separating "dispatched" from "observed" from "validated" is what keeps the trust story honest; R1 is the load-bearing sentence.
- Deriving `missed` rather than reporting it converts a false failure into a scheduling signal, which is the correct semantics for an absent callback.
- Enforcing quotas at dispatch is the only place enforcement is possible.

## Trade-offs

- No hard timeout enforcement; a runaway CI job is the customer's cost and the customer's control.
- Timeliness depends on callbacks; without them, a completed run may sit as `missed` until the receipt is uploaded, which requires careful UI copy.
- No live progress; the UI shows "dispatched 4 minutes ago", not a progress bar.
- Reconciliation polling adds a provider API dependency and rate-limit exposure.

## Consequences

- `STATE-MACHINES.md` §2 is rewritten; the heartbeat rule and the timeout transition are deleted.
- `DATA-MODEL.md` §2.9 changes: remove `status` values `queued`/`running`/`timed_out`; add `executor`, `ci_run_id`, `run_attempt`, `dispatched_at`, `observed_at`, `observation_source`; remove the duplicate `result` column (the receipt is authoritative).
- `PRD.md` FR-009 and AC-008 are rewritten around `missed` and `dispatch_failed`; the 5-minute alert target applies to dispatch failure, not to verification.
- Alert taxonomy becomes: `dispatch_failed`, `missed`, `observed_failed`, `observed_partial`. The last two require a receipt, so they can never fire without evidence.
- The threat "runner lost (heartbeat)" is replaced by "callback lost", which is a data-reconciliation problem, not a security one.

## Reversal conditions

If a hosted runner is ever added under ADR-0003's reversal conditions, it gets its own executor path (`executor: "hosted"`) with an internal queue, timeouts and heartbeats. **This ADR's observation model remains the only model for customer CI**; the two must not be merged into one state machine, because the guarantees differ.
