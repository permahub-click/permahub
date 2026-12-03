# State Machines

Every transition lists: **from → to**, guard, action, emitted event, and failure behaviour. Transitions not listed are illegal and must be rejected at the domain layer (not only in the UI).

---

## 1. Snapshot lifecycle

```mermaid
stateDiagram-v2
  [*] --> started: create
  started --> uploading: manifest valid, secrets clear
  uploading --> verifying: all objects written
  verifying --> complete: read-back hashes match
  verifying --> failed: hash/size mismatch
  uploading --> failed: storage error / quota
  started --> failed: manifest invalid / secret detected
  complete --> [*]
  failed --> [*]
```

| From | To | Guard | Action | Event |
|---|---|---|---|---|
| — | started | caller authorized; manifest valid | allocate `snapshot_id` | `SnapshotStarted` |
| started | uploading | secret scan clean; inventory built | write objects | — |
| uploading | verifying | every declared object persisted | read-back verification | — |
| verifying | complete | digest + all object hashes match | persist `completed_at`; index | `SnapshotCompleted` |
| verifying | failed | mismatch | delete partial index; retain objects for GC | `SnapshotFailed` |
| uploading/started | failed | error | record reason; no snapshot record exposed | `SnapshotFailed` |

**Immutability:** `complete` is terminal. Identity is `content_digest`, computed over the content set only (capture metadata excluded), so a re-snapshot of identical content with identical completeness returns the **existing** snapshot and new capture metadata is logged as an audit event, not stored as a second snapshot (ADR-0014 R1–R2). A changed completeness status genuinely changes identity.
**Completeness:** `complete` here describes the snapshot record only. `completeness.status` is derived from the exclusion list and may be `partial` or `degraded` even for a `complete` record; it must never be rendered as a claim that the project's entire state was captured.
**GC:** objects unreferenced by any `complete` snapshot are collected after 24 h.

---

## 2. Verification run lifecycle

Permahub does **not** execute verification. It dispatches to the customer's CI and records what comes back (ADR-0013). There is therefore no queue, no `running` state, no heartbeat and no control-plane timeout.

```mermaid
stateDiagram-v2
  [*] --> requested: manual/schedule/snapshot/agent
  requested --> dispatched: CI accepted the workflow
  requested --> dispatch_failed: retries exhausted / provider refused
  requested --> cancelled: cancelled before dispatch
  dispatched --> observed: receipt arrived, schema valid, signature verified
  dispatched --> missed: expected window elapsed with no receipt
  missed --> observed: late receipt arrives
  observed --> [*]
  missed --> [*]
  dispatch_failed --> [*]
  cancelled --> [*]
```

| From | To | Guard | Action |
|---|---|---|---|
| — | requested | snapshot record `complete`; quota available | allocate run; record `trigger`, `executor` |
| requested | dispatched | CI accepted the workflow | record `ci_run_id`, `run_attempt`, `dispatched_at` |
| requested | dispatch_failed | retries exhausted | record provider error; alert |
| requested | cancelled | user or operator action before dispatch | record cancellation; no receipt exists |
| dispatched | observed | receipt received; schema valid; signature verified | copy `outcome` and `failure_category`; record `observed_at`, `observation_source` |
| dispatched | missed | `now > dispatched_at + expected_window` | derive absence; alert |
| missed | observed | late receipt arrives | as above; clear the absence |

**Rules**
- `observed` means "a receipt arrived and its signature verified". It does **not** mean Permahub validated the run (ADR-0013 R1); the receipt's `trust_model` states what the record is worth.
- Timeouts are set by the CI workflow. A CI timeout arrives as a receipt with `outcome: failed`, `failure_category: timeout`, `timed_out: true`. Permahub never terminates a run and must not claim to.
- `missed` is an absence, not a failure, and is never counted in failure rates.
- A `skip`ped required check, or a manifest whose only behavioural checks are trivial, caps `outcome` at `partial` (ADR-0014).
- Local/offline verification (`executor: local`) goes from `requested` straight to `observed` with `observation_source: local`; it never dispatches.
- Retries create a new run; receipts are never overwritten.

---

## 3. Project continuity status (derived)

```mermaid
stateDiagram-v2
  [*] --> unknown: create
  unknown --> pending: first snapshot
  pending --> verified: receipt outcome verified
  pending --> partial: receipt outcome partial
  pending --> failing: receipt outcome failed
  verified --> partial: receipt outcome partial
  verified --> failing: receipt outcome failed
  partial --> verified: receipt outcome verified
  partial --> failing: receipt outcome failed
  failing --> verified: receipt outcome verified
  failing --> partial: receipt outcome partial
  verified --> stale: no observed receipt within 2x cadence
  partial --> stale: no observed receipt within 2x cadence
  failing --> stale: no observed receipt within 2x cadence
  stale --> pending: snapshot/verify scheduled
```

| Status | Meaning | UI treatment |
|---|---|---|
| `unknown` | No snapshot/verification yet | Grey "Not set up" |
| `pending` | Snapshot exists; no observed receipt | Amber "Awaiting first check" |
| `verified` | Latest observed receipt is `verified` | Green + timestamp + receipt link |
| `partial` | Latest observed receipt is `partial` (integrity/build passed, coverage or completeness did not) | Amber + what was not checked |
| `failing` | Latest observed receipt is `failed` | Red + failure category + remediation |
| `stale` | No observed receipt within 2× cadence | Amber "Overdue" |
| `archived` | Project archived | Hidden by default |

**Invariant:** the status is derived from the latest **observed** receipt and the schedule; it is never manually editable. `missed` and `dispatch_failed` runs do not change a project's status — they are scheduling signals, not evidence.

---

## 4. Receipt lifecycle

```mermaid
stateDiagram-v2
  [*] --> issued: run completed
  issued --> verified_externally: third-party verifier succeeds
  issued --> invalidated: signature/key compromise (exceptional)
  issued --> expired: retention elapsed
  verified_externally --> expired: retention elapsed
  invalidated --> [*]
  expired --> [*]
```

| From | To | Guard | Action |
|---|---|---|---|
| — | issued | run terminal with a derived `outcome` | canonicalize v2 body, sign per `trust_model`, persist canonical bytes |
| issued | verified_externally | offline verifier validates | increment counter; audit |
| issued | invalidated | key compromise declared | mark invalid; publish advisory; never delete history |
| issued/verified | expired | retention policy | purge body, keep hash + tombstone |

**Important:** `expired` is a retention state, not a validity judgment. An expired receipt still verifies cryptographically if a copy exists; the UI must say "no longer retained", not "invalid".

**Trust model:** `issued` records its `trust_model`. `verified_externally` may only be set for `keyless` records; a `self` record that verifies cryptographically is still a self-attestation, and a `notary` record is a notarised claim. Revocation of `issuer_key_id` moves the key, not the receipt: historical receipts remain valid-if-signed and the verifier reports the key's status alongside the record (ADR-0010 R6).

---

## 5. Subscription lifecycle

```mermaid
stateDiagram-v2
  [*] --> trialing: signup
  trialing --> active: payment method added
  trialing --> expired: 14 days elapsed
  active --> past_due: payment fails
  past_due --> active: payment succeeds
  past_due --> canceled: 14 days unpaid
  active --> canceled: user cancels
  canceled --> active: reactivated before period end
  canceled --> expired: period end
```

| Transition | Guard | Effect on data |
|---|---|---|
| trialing → expired | no payment | downgrade to free; projects over limit become read-only (never deleted) |
| active → past_due | webhook | grace period; verification continues for 14 days |
| past_due → canceled | 14 days | downgrade at period end |
| canceled → expired | period end | history retention per free plan; bundles in managed storage retained 30 days then deleted with notice |

**Rule:** billing state never deletes a customer's only copy of a bundle without a 30-day notice and an export path. This is a product promise, not a billing edge case.

---

## 6. Token lifecycle

`active → expired | revoked`; revocation is immediate for new requests (cache TTL ≤60 s). A revoked token cannot be un-revoked; issue a new one.

---

## 7. Cross-machine invariants

1. A `Snapshot.complete` record is required before a run may reach `requested`.
2. `VerificationRun.observed` is required before a receipt may be `issued`; the control plane never derives an outcome without a receipt.
3. `Project.status = verified` is required to display a green badge; the badge must link to the receipt and state the `trust_model`. A `partial` outcome or a `partial`/`degraded` snapshot can never render as green.
4. No transition may be triggered by an LLM or an unauthenticated webhook.
5. Every transition appends an audit event; audit failure fails the transition (fail-closed) for security-relevant actions (token, member, delete, receipt invalidation).
