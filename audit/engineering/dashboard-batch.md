# Dashboard Phase 3 verification

Local dashboard batch on 2026-12-13. The working tree was shared with other batches. HEAD was `19f9866` at inspection and `9dfad81` at final review. Dashboard changes are uncommitted. Scope includes the existing Astro web app, fixture and unit tests, and this report. No dependency, schema, provider, server-side authorization, or billing changes.

## Finding evidence

| Finding | Local status | Implementation and checks |
| --- | --- | --- |
| PH-UX-001 | VERIFIED | [AppShell](../../apps/web/src/components/AppShell.astro) exposes Account in the mobile toolbar using the same native dialog and controls as the desktop sidebar. Chromium checked one visible accessible opener, height at least 44 CSS pixels, keyboard opening, initial focus, Tab to picker, switching between two workspaces, Escape, restored focus, removal of prior resource links and no page overflow at 320, 390, 768, 1199 and 1200 CSS pixels. The second workspace has a long Vietnamese name. The 390 run used dark mode. The 320 run also checked the dialog at 200% root text size. |
| PH-UX-002 | VERIFIED | [Dashboard](../../apps/web/src/scripts/dashboard.ts) now keeps snapshots per project. [Scope refresh](../../apps/web/src/scripts/resource-index.ts) replaces a snapshot only after every page validates. Failed reads retain and mark prior results. Explicit access denial or removal clears them, including a non-JSON 403. A client or workspace switch invalidates previous reads and results. The index distinguishes loading, incomplete, unavailable and confirmed empty views. A single-project retry reads only that project. Usage reads have an independent abort signal. |
| PH-UX-003 | VERIFIED | [Settings](../../apps/web/src/components/Dashboard.astro), [workspace controls](../../apps/web/src/components/WorkspaceControls.astro), [landing copy](../../apps/web/src/components/LandingPage.astro) and [navigation](../../apps/web/src/scripts/navigation.ts) distinguish saved browser keys from in-memory CLI imports. Browser tests exercised browser key creation and persistence, disconnect and reload without a second start, Forget followed by a zero-count IndexedDB store and disconnected reload, and a separate ephemeral CLI import followed by reload. |
| PH-DATA-003 | VERIFIED for UI | [Usage](../../apps/web/src/scripts/workspace.ts) and Overview consume signed account and workspace totals in the existing `registered-content` response. The UI shows verified, preparing and total bytes, explains lifetime accounting across renewals and the distinct role of rollback retention, and reports missing measurements as unavailable. The fixture returned 480 MiB verified (8 × 60 MiB) plus 1 KiB preparing, or 503,317,504 B attributed. Tests cover Usage navigation and reload, missing workspace totals and an unrelated account response. No per-generation breakdown is inferred from aggregate counters. Server policy, accounting and documentation have separate evidence. |

## Counterexample and regression scope

The first implementation still awaited the slowest request in a four-project batch before rendering. Holding the Fullstack request open caused the new browser assertion to receive zero links instead of three after five seconds. After publishing settled scopes on the next animation frame, the assertion passed before releasing the request. All four links appeared afterward. Batches retain the existing concurrency ceiling of four. A retry waits until pending reads finish. Later batches can still wait for a slow request in an earlier batch.

[Unit checks](../../apps/web/src/scripts/resource-index.test.ts) enumerate all 16 combinations of success and timeout for four scopes with previous rows and successful empty retries. They also cover malformed metadata, project mismatch, explicit denial or removal, and aborted reads. This finite enumeration only covers those modeled combinations. [Chromium cases](../../apps/web/e2e/dashboard-fixtures.spec.ts) additionally exercise 503, simulated transport timeout, malformed metadata, combined failures, filtered unavailability, stale display, denial, recovery and all-empty results. A transport timeout uses Playwright's `timedout` failure and does not measure a 30-second deadline.

## Reproduction and results

From the repository root, with an installed Chromium matching Playwright. Ports 45831 and 45832 were reserved with the lead. The local preview used 45831. Browser routes fulfilled API requests for 45832 without starting an API server. The test configuration uses one worker, no retries and a 120-second global cap. The shell also bounded each command and the full run.

```sh
h=$(mktemp -d /tmp/ph-dashboard.XXXXXXXX)
env -i PATH="$PATH" HOME="$h" XDG_CONFIG_HOME="$h/config" XDG_CACHE_HOME="$h/cache" \
  XDG_DATA_HOME="$h/data" XDG_STATE_HOME="$h/state" ASTRO_TELEMETRY_DISABLED=1 \
  PLAYWRIGHT_BROWSERS_PATH="$HOME/.cache/ms-playwright" \
  PUBLIC_PERMAHUB_API_URL=http://127.0.0.1:45832 PUBLIC_PERMAHUB_ENV=local \
  timeout -k 5s 240s bash -c '
    timeout 90s bun run --cwd apps/web typecheck &&
    timeout 30s bun test ./apps/web/src/scripts &&
    timeout 75s bun run --cwd apps/web build &&
    timeout 140s node_modules/.bin/playwright test -c apps/web/playwright.fixtures.config.ts'
```

| Check | Result |
| --- | --- |
| Astro check and TypeScript | PASS, 37 files, 0 errors, 0 warnings and one pre-existing unused `currentRepo` hint |
| Bun 1.4.2 web units | PASS, 6 tests across 3 files, 346 assertions, including 4 new tests |
| Static Astro build and project asset check | PASS, 12 pages, 37 assets checked across both existing app outputs, each ≤ 95,000 bytes |
| [Isolated Chromium config](../../apps/web/playwright.fixtures.config.ts) | PASS, 12/12 in 19.7 seconds on final run |
| Biome lint | PASS for the five configured files in this change, `workspace.ts`, `dashboard.ts`, `v2-api.ts`, `navigation.ts` and `dashboard-fixtures.spec.ts` |
| `git diff --check -- apps/web` | PASS for tracked changes |

Only fixture identities, generated test keys, local static assets and intercepted responses were used. No live OAuth, provider, Worker/D1 integration, full delegated E2E suite, screen reader, physical touch device or non-Chromium browser was verified in this batch. Default root and CI orchestration were left unchanged. Project-wide formatting and Phase 4 work are outside this handoff.
