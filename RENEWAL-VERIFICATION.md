# Renewal verification — 2026-12-05

> Historical snapshot. The original revision and assumptions below are preserved. See [current capabilities, architecture and quota policy](CAPABILITIES.md) for the current implementation.

Worker D1 fixtures only; no Irys upload, signer, funding or provider operation.

| Task | Verification |
| --- | --- |
| Storage renewal orchestration | Corrected local fixtures first; parent captured missing-export behavioral FAIL in `/tmp/permahub-renewal-before.log` with implementation temporarily removed. PASS after implementation: prepare → receipt → readback → verify → guarded CAS; failed verification preserves active pointer. |
| Publication admission after prepare | FAIL: policy revoked inside prepare still invoked `writeReceipt` once. PASS: policy/account/pointer/claim guards run atomically immediately before entering publishing; `writeReceipt` invoked zero times after revocation, old pointer preserved and job failed. Fix `355b89a`. |
| Delayed outbox failure fence | FAIL: clock advanced past lease expiry during failed send but stale lease was released and retried. PASS: retry uses failure-time clock; expired lease remains untouched with stale=1. |

Publication ambiguity is recorded as outcome_unknown and is never silently resubmitted. Initial fixture setup failures were corrected before judging behavior.

Review confirmed renewal compares the complete required path/digest/size set against the old generation, hashes the prepared locator manifest, passes the exact receipt and readback references into the trusted verification port, and guards final active-pointer CAS. Receipt trust and readback verification belong to the injected server-only trusted port; these fixtures do not establish live receipt authenticity or Irys retention. The scheduler has no concrete publisher/signer, and no provider call was made.

After the review fixes, `test/storage-renewal.test.ts` passed 3/3 and `test/outbox-consumer.test.ts` passed 3/3 under `HOME=/tmp/permahub-r3-home WRANGLER_SEND_METRICS=false`. Policy/pointer can still change after the final D1 check and before a separately hosted publisher receives a request; the trusted publisher must independently enforce its authority boundary.
