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

**Immutability:** `complete` is terminal. A re-snapshot with identical inputs produces the same digest (dedupe) and a new `snapshot_id` only if metadata differs; otherwise return the existing snapshot.
**GC:** objects unreferenced by any `complete` snapshot are collected after 24 h.

---

## 2. Verification run lifecycle

```mermaid
stateDiagram-v2
  [*] --> queued: manual/schedule/snapshot/agent
  queued --> running: runner claims
  queued --> cancelled: user cancels before start
  running --> passed: integrity, deps, build, all checks pass
  running --> failed: any check fails
  running --> timed_out: budget exceeded
  running --> cancelled: user cancels / runner lost
  passed --> [*]
  failed --> [*]
  timed_out --> [*]
  cancelled --> [*]
```

| From | To | Guard | Action |
|---|---|---|---|
| — | queued | snapshot complete; quota available | enqueue with idempotency key |
| queued | running | runner capacity + valid token | record `started_at`, environment fingerprint |
| running | passed | all required checks `pass` | issue receipt (`result=pass`) |
| running | failed | any required check `fail` | issue receipt (`result=fail`, category) |
| running | timed_out | elapsed > `timeout` | kill sandbox; issue receipt (`timeout`) |
| queued/running | cancelled | user or operator action | record cancellation; no receipt for cancelled runs |

**Rules**
- A `skip`ped required check prevents `passed` (unless the check is declared optional in the manifest).
- Runner loss (no heartbeat 90 s) → `failed` with `environment`, not `timed_out`.
- Retries create a new run; receipts are never overwritten.

---

## 3. Project continuity status (derived)

```mermaid
stateDiagram-v2
  [*] --> unknown: create
  unknown --> pending: first snapshot
  pending --> verified: receipt pass
  pending --> failing: receipt fail
  verified --> failing: receipt fail
  failing --> verified: receipt pass
  verified --> stale: no verification within 2x cadence
  failing --> stale: no verification within 2x cadence
  stale --> pending: snapshot/verify scheduled
```

| Status | Meaning | UI treatment |
|---|---|---|
| `unknown` | No snapshot/verification yet | Grey "Not set up" |
| `pending` | Snapshot exists; no completed verification | Amber "Awaiting first check" |
| `verified` | Latest completed receipt is `pass` | Green + timestamp + receipt link |
| `failing` | Latest completed receipt is `fail` | Red + failure category + remediation |
| `stale` | No verification within 2× cadence | Amber "Overdue" |
| `archived` | Project archived | Hidden by default |

**Invariant:** the status is derived from the latest receipt and schedule; it is never manually editable.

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
| — | issued | run terminal with result | canonicalize, sign, persist |
| issued | verified_externally | offline verifier validates | increment counter; audit |
| issued | invalidated | key compromise declared | mark invalid; publish advisory; never delete history |
| issued/verified | expired | retention policy | purge body, keep hash + tombstone |

**Important:** `expired` is a retention state, not a validity judgment. An expired receipt still verifies cryptographically if a copy exists; the UI must say "no longer retained", not "invalid".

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

1. `Snapshot.complete` is required before `VerificationRun.queued`.
2. `VerificationRun.passed` is required before `Receipt.issued(result=pass)`.
3. `Project.status = verified` is required to display a green badge; the badge must link to the receipt.
4. No transition may be triggered by an LLM or an unauthenticated webhook.
5. Every transition appends an audit event; audit failure fails the transition (fail-closed) for security-relevant actions (token, member, delete, receipt invalidation).
