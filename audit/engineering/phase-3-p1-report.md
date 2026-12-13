# Phase 3 local integration and Phase 4 progress

## Production blockers

The [provider report](provider-readiness.md) covers configuration and preflight (568694e). Production remains blocked. No deployment, live secret checks, provider transactions, or remote migration occurred. A valid static profile alone cannot attest runtime permissions, cron delivery or provider behavior.

The AppForge change in 9dfad81 checks current resource permissions when claiming a backup and returns the terminal status on replay. Local D1 covers removal, downgrade and legacy replay. External publication remains unverified. The signed usage response now reports the lifetime generation policy (6dc7043). The accounting query and stored history are unchanged. The local scheduler, storage and readiness subset passed 47/47 plus 9/9 preflight.

The [dashboard report](dashboard-batch.md) covers mobile access, partial results and storage visibility. The fixture suite now has a separate CI command, `bun run test:dashboard`. It builds for a local API origin before starting Astro preview. Run the normal build again before packaging. The regular Playwright configuration still discovered all 50 original tests before the later authentication additions. The isolated Chromium suite passed 12/12.

## Regression at 9f0c0ca

- Root orchestration passed 564 tests, comprising 170 Bun tests including six web units, 18 Node adapter tests, nine Worker preflight tests and 367 Worker runtime tests. Subset runs overlap this count.
- Workspace typechecking passed. Biome lint and format passed across 125 configured files. Files outside the include list remain outside this result.
- CLI lifecycle passed against a local Worker with the inherited HOME and XDG paths pointed at one mode 0500 directory. That directory remained empty. The child test also checked the actual HOME and four XDG file destinations. This does not trace all filesystem writes.
- The sandbox could not start the local server or Miniflare. The successful integration runs used loopback outside that sandbox with temporary home directories.

## Subsequent keyboard changes

A separate Chromium run passed four selected workspace journeys without retries. Review focus moves to the heading and Tab reaches the checkbox. The error is associated with the checkbox. AppForge removal follows the nearest row and renumbers its accessible label. Star toggles update the existing buttons. Find ignores composing Enter and the legacy 229 event. The suite also verified a failed resource refresh and retry against local D1. Physical IME, assistive hardware and other browsers remain untested.

## Device sign-in recovery

All 17 tests in auth-redirects.spec.ts passed in Chromium with no retries after updating the historical expectation for a second start. An unexpired request is reused. The test advances browser time by 601 seconds and verifies a new start with the same device key. Other fixtures cover timeout, stopping a poll, offline retry and status-specific messages without reflecting arbitrary response bodies. This evidence covers a pending authorization already saved to IndexedDB. It does not establish cross-tab serialization or recovery if the initial start response was lost before persistence. Live OAuth was not used.

The final web typecheck reported zero errors, zero warnings and two hints including legacy keyCode compatibility. The normal web build produced 12 pages and checked 37 assets across both app outputs. The root run predates the keyboard and sign-in changes. Only the selected browser journeys above were rerun for those changes.
