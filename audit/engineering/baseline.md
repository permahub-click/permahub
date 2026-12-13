# Engineering baseline — Phase 1

## Scope and safety

Baseline started 2026-12-12 (Asia/Saigon) against `main`, HEAD `5146f4c2d3b6a74f23a663c3bce715580be94a74`. There are 84 reachable commits. Tracked working tree was clean; the existing untracked `audit/comprehensive/` reports and evidence are user input and must not be overwritten or committed with remediation batches. No AGENTS.md exists in the repository. DEVELOPMENT.md and every comprehensive audit report have been read. No production access, provider transactions, key provisioning, destructive migration or deployment is authorized or performed.

Package manager: Bun 1.4.2; Node v24.22.1; rustc/cargo 1.96.1. Root Bun workspaces cover shared, CLI, Worker, providers, builds, Akash adapter, web and landing. `pnpm` is not this repository's package manager.

## Re-executed checks

| Command | Result | Evidence / limitation |
|---|---|---|
| `bun run typecheck` | PASS, 67.288 s | All workspace scripts; no source changes |
| `bun run lint` | PASS, 0.667 s | 113 allowlisted files; not whole-source assurance |
| `bun run format:check` | FAIL, 1.164 s | Exactly auth-redirects.spec.ts, workspace.ts, git-auth.ts |
| `bun run test` | PASS | Bun 150 + Akash 18 + Worker 294 = 462 tests; Worker 26 files, 90.84 s |
| `cargo test --workspace --locked` | PASS | 7 unit + 1 authenticated + 5 protocol = 13; offline dependency mode; fixture-only |
| `bun test ./apps/web/src/scripts` | PASS, 2/2 current units | 54ms, 8 assertions; initial non-`./` run also discovered two ignored historical copies, excluded from current count |
| `bun run build` | PASS, 16.049 s | Astro static dashboard + asset check |
| `bun run build:landing` | PASS, 12.746 s | Astro static docs/landing + asset check |
| `bun run --cwd packages/cli build` | PASS, 1.361 s | Compiled CLI |
| `bun run test:cli:e2e` | PASS, 49.314 s | Isolated local D1/Worker and HOME/XDG supplied externally |
| `bun run test:docs` | PASS on isolated rerun | 10/10 Chromium (1.1m); first isolated run lacked binary and executed no assertions; explicit installed browser binary resolves environment failure |
| `bun run test:e2e` | PASS on isolated rerun | 50/50 Chromium; explicit installed browser binary, isolated HOME/XDG; first attempt failed before browser launch |
| `bun audit --json` | FAIL, 1.841 s | Advisories returned; installed-version/reachability triage pending Phase 5 |
| Existing performance benchmark | None found in tracked code | Reproducible benchmark suite required; dependency examples are not project benchmarks |

Commands ran with allowlisted environment and temporary HOME, XDG config/cache/data/state, telemetry disabled and no provider credentials. Root launcher currently strips inherited XDG variables; its isolated HOME still protects root tests. CLI lifecycle only isolates HOME internally and passed because outer launcher supplied XDG. Both are tracked remediation items.

Raw baseline logs are under `/tmp/permahub-engineering-baseline/`, `/tmp/permahub-engineering-build-baseline/`, and `/tmp/permahub-engineering-rust-baseline.log`. Final durable summaries must include counts and environment rather than assume these temporary logs persist.

## Source-size baseline

Tracked files measured with `git ls-files`, counting physical lines including blank lines/comments. TS: 152 files / 32,369 lines; Rust: 3 / 1,703; MJS: 18 / 1,785; Astro: 21 / 639; CSS: 5 / 1,576; SQL: 19 / 701. These include tests and tracked design tooling; they are not semantic or cyclomatic complexity. Code total for these extensions: 38,773 lines. Markdown and lock/generated JSON excluded from that code total. No deletion quota is applied.

## Confirmed starting counterexamples

- Authorized valid renewal HTTP bodies fail against an empty allowed-key list.
- Worker bare digests do not match publisher prefixed digests.
- Renewal scheduler excludes a source forever after any renewal job exists.
- Multi-owner recovery revokes N rows but transaction guard requires exactly one.
- Git helper uploads before server admission; native/v1 registrations have no D1 byte attribution.
- Legacy v1 refs check current key but omit current resource permission.
- Production Wrangler has neither control DB/environment nor cron; live deployment impact remains unverified.

## Assumptions and external limits

Local D1/DO and loopback providers cannot establish Cloudflare production behavior, provider funding, retention, WorkOS live configuration, chain availability or registry provenance. No physical IME, screen-reader or touch-device evidence is available yet. Tests are verification, not formal proof.

Astryx principles were consulted for the existing dashboard; preserve its Astro frame/components and semantic tokens. Effect MCP documentation was requested but the upstream documentation URL returned HTTP 404; no Effect API is inferred from this failure and no dependency is added on that basis. Headroom was invoked for evidence condensation; its configured local proxy was unavailable and it returned a no-op result.
