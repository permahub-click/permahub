# Permahub v2 — Integration verification

Date: 2026-12-07 (Asia/Saigon).

The application now connects the v2 workspace UI to signed v2 API requests. The web and public landing entrypoints share the same landing component. The v2 prototype and its sample data remain separate from application state.

## Implemented scope

- A single account/workspace dialog, local encrypted identity import, explicit connect/claim, and imported signing-key disposal on page exit/reload.
- Workspace resource discovery across all four products, product/project selection, resource links containing only workspace/project/resource IDs, scoped search/filter, list/grid, quick Find, and memory-only Starred preferences.
- Guided project/resource metadata creation using current server versions and retained command identities for retries. A resource-creation failure keeps its already-created project.
- Site active-content summary and Content → Release → Review publication flow. Release metadata and channel activation use separate signed commands. Failed/uncertain activation preserves the publication intent and reports operation evidence separately from routing/TLS.
- Fullstack desired/provider/runtime observations and safe Stop confirmation; AppForge artifact-reference fields and server-version hydration. Legacy public owner exploration remains independently available.
- Shared v2 styling, light/dark themes, native dialogs, visible focus, responsive layout and public landing with real dashboard links and explicitly illustrative preview content.

## Runtime environment

Browser journeys run against Astro at `http://127.0.0.1:14321` and a real local Wrangler Worker at `http://127.0.0.1:18787`. Tracked D1 migrations apply to the isolated test state at `/tmp/opencode/permahub-web-e2e-state`. Each signed metadata journey uses a fresh randomly generated test identity. Production and public beta deployments are outside this verification.

Tests named `[failure fixture]` or `[UI fixture]` explicitly inject records/responses to exercise UI failure handling or unavailable provider states. Those results are not evidence of live Irys publication, Akash execution, registry verification or external-provider availability.

## Verification results

Reverified on 2026-12-08 (Asia/Saigon) after integrating the latest `origin/main` UI/docs changes with account authentication, resource access controls, storage attribution, and renewal changes.

| Check | Result |
| --- | --- |
| Lint, formatting, workspace typecheck | Passed |
| Dashboard, landing/docs and CLI builds; asset size checks | Passed |
| Shared, CLI, provider and build unit tests | 150 passed |
| Akash adapter fixture tests | 18 passed |
| Worker integration tests with isolated D1/DO runtimes | 279 passed |
| Rust Git helper tests | 10 passed |
| Signed CLI lifecycle across all four product domains | Passed |
| Landing/docs Chromium journeys | 10 passed |
| Dashboard Chromium journeys | 40 passed |
| UI/UX plugin registry, persona and bundle tests | 4 passed |

The browser device key is non-exportable and persists in IndexedDB for account sign-in. Imported CLI identities remain in page memory and are cleared on reload. Auth redirect and recovery fixtures do not establish that hosted WorkOS login is configured on the public beta.

## Remaining external verification

Native local-folder publication, live Irys provider writes/readback, source builder/publisher infrastructure, Akash provider readiness/closure/settlement, external routing and TLS require separately configured capabilities. The UI keeps the corresponding blockers and unknown states. Real touch devices, additional browser engines and VoiceOver/NVDA have not been tested in this session.
