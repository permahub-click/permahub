# Stage 6 verification — 2026-12-05

> Historical snapshot. The original revision and assumptions below are preserved. See [current capabilities, architecture and quota policy](CAPABILITIES.md) for the current implementation.

Verified the existing implementation with `git diff -- apps/web packages/cli` and searches for operation polling, bindings, logs, key add/revoke routes before editing. Existing dashboard queries already propagated D1 bookmarks; existing build logs were bounded and digest-checked at the server/client boundary, but the dashboard displayed raw JSON. No runtime log transport exists.

| Task | Before | Change and after evidence |
| --- | --- | --- |
| Operation polling | Inspection fetched a single signed snapshot; new polling regression failed because helper was absent. | Accepted/running commands and operation inspection poll the signed operations query using the existing bookmarked V2 client. Terminal and abort regression PASS. Polling stops at terminal, missing record, scope abort or query error. |
| Build log viewer | Raw JSON, manual build ID, no dashboard redaction; new regression failed because viewer was absent. | Select a build from history, read at most 10 cursor pages, retain at most 64,000 display characters, redact common credentials/private-key blocks across chunks and pages, render text nodes. Redaction/bounds regression PASS; Chromium paginated log fixture PASS. |
| Runtime logs | No runtime transport is implemented. | Remains unavailable; the log viewer explicitly reports this. No runtime streaming or provider readiness claim. |
| Assigned Site binding | No R3 assigned-hostname form; Chromium regression timed out on missing form. | Selected Site/main-channel status supplies the CAS version; user enters subdomain. Chromium fixture verifies exact `sites.bindings.create` payload and PASS. Backend checks remain authoritative. |
| Existing record selection | Release IDs required copying from history; Chromium regression failed on missing selection button. | History provides release/generation/workload selection and build/source/configuration selection; workload/generation versions are copied into relevant forms. Chromium release selection PASS. |
| CLI key lifecycle | `resolveControlRoute('key','add'/'revoke',account)` returned undefined; regression FAIL. | Explicit account-scoped v2 add/revoke commands; six transport tests PASS including signed envelopes and no mutation auto-retry. No recovery command was added. |

Validation used `HOME=/tmp/permahub-stage3-home`; no real `.permahub` directory was accessed.

- `bun test apps/web/src/scripts/operation-polling.test.ts apps/web/src/scripts/log-viewer.test.ts packages/cli/src/control.test.ts`: 8 PASS.
- `bun run test:e2e -- --workers 1`: 9 Chromium tests PASS against local Worker/D1 and explicit browser fixtures. Binding and log provider responses are mocked fixtures, not provider integrations.
- Web and CLI typechecks PASS; one pre-existing unused `currentRepo` hint remains.
- `bun run --cwd apps/web build`: PASS; asset size check PASS.

Remaining usability limits: cross-project Fullstack service linkage, OCI artifact paths and first source/archive references still need identifiers or explicit metadata; selected historical records remove copying for common release, generation, workload and build actions. No runtime log source, live signer, live provider operation or deployed backend capability was proved. Common-pattern log redaction is best effort; logs must still be reviewed before sharing.

Commits: `2a96582`, `8d03a79`, `b3bdc7d`, `003134a`, `a4d247e`, `5179808`, `c6cefbb`. The three authoritative documents were not changed.
