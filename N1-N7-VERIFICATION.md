# R3 binding cleanup verification — 2026-12-05

> Historical snapshot. The original revision and assumptions below are preserved. See [current capabilities, architecture and quota policy](CAPABILITIES.md) for the current implementation.

Before implementation, `git status --short`, `git diff --stat` and `rg` searches for `cloudAlias`, `/repo-record`, `released_fqdn`, `auditDetail`, `rejectNonce`, `DROP TABLE site_channels` and binding functions confirmed the findings still existed. The initial tracked tree was clean; the existing untracked `5680b4a.patch` was preserved. No authoritative document was edited.

| Finding | Verified baseline | Regression before fix | Result after fix | Commit |
| --- | --- | --- | --- | --- |
| N1 | `assertSiteHostnameVacant` evaluated `cloudAlias` in its default argument, before its catch. | FAIL: valid direct DNS name with an unrepresentable alias rejected with DNS-label error. | PASS: direct-name lookup succeeds when vacant and rejects a claimed direct name. | `51ab108` |
| N2 | `/repo-record` aborted all previews on the first v2 hostname conflict. | FAIL: expected HTTP 200, received 409 when blocked branch preceded healthy branch. | PASS: conflicting preview skipped; healthy preview recorded. Invalid alias conversion is skipped; D1 availability errors still fail closed. | `063b757` |
| N3 | `createSiteBinding` changed the FQDN without recording the released value. | FAIL: `released_fqdn` was undefined after rebind. | PASS: result and audit contain the old hostname; retry replays exact result. Batch CAS includes the previous hostname snapshot. | `90b6bf7` |
| N4 | `auditDetail?: Record<string, unknown>` accepted arbitrary keys. | FAIL: TypeScript TS2578, unused `@ts-expect-error` on a `private_key` audit field. | PASS: typed allowlist permits only `released_fqdn`; compile regression rejects arbitrary fields. | `ea81707`, literal correction `a679486` |
| N5 | `rejectNonce` SELECT is **outside** the command/query batch. `nonceStatement` INSERT is **inside** the batch, constrained by nonce uniqueness. | Inspection only, as requested. | Reported; no nonce refactor. | This report |
| N6 | F2 availability fixture executed `DROP TABLE site_channels`. | FAIL: new schema-preservation assertion raised `no such table: site_channels`. | PASS: scoped Proxy injects only the hostname SELECT failure, restores the DB binding in `finally`, preserves schema and legacy reads. | `a38f8c4` |
| N7 | Unbind of a channel without an FQDN fell through to `fqdn = NULL` guard semantics. | FAIL: generic `VERSION_CONFLICT` instead of explicit unassigned-hostname message. | PASS: explicit HTTP 409 `CONFLICT`; channel/version and command count unchanged. | `5c417ae` |

Validation used `HOME=/tmp/permahub-r3-home` and `WRANGLER_SEND_METRICS=false`. No real home key directory was accessed.

```sh
HOME=/tmp/permahub-r3-home WRANGLER_SEND_METRICS=false bun run --cwd packages/worker test -- test/products.test.ts
HOME=/tmp/permahub-r3-home bun x tsc --noEmit -p packages/worker/test/typechecks/tsconfig.json
git diff --check
```

The products suite passed **34/34** local Worker/D1 fixture tests; the dedicated N4 compile regression passed. Individual failing regressions were run before each corresponding fix. A transient N2 edit caused an invalid `continue` transform failure and was corrected before the successful regression run; that transform failure is not counted as behavioral FAIL evidence. The first N2 failing run also reported a Vitest isolated-storage teardown issue after its expected HTTP-status assertion failure; the corrected run and complete products suite passed cleanly.

These are local fixture checks, not live provider integration evidence or production readiness. No provider operation, provisioning, funding, broadcast, Recovery API, Mainnet/Aleph access, or Free AppForge binary/media upload was performed.
