# Screen Specifications

Each screen: purpose, data, states, actions, copy, requirements, accessibility. Screens map to PRD IDs; anything without a requirement is out of MVP.

---

## S1 — Sign in / Sign up

| Field | Detail |
|---|---|
| Purpose | Establish a session; no product value yet |
| Data | Email, OAuth provider, workspace invite (optional) |
| States | Default, invalid email, unverified email, rate-limited, SSO required |
| Actions | Continue with email, continue with GitHub/Google, accept invite |
| Copy | "Sign in to see your projects' continuity status." |
| Requirements | — (auth is infrastructure) |
| A11y | Single H1, labeled inputs, error `aria-live="assertive"` |

**Rule:** no credit card, no workspace naming, no onboarding survey before first value.

---

## S2 — Projects list

| Field | Detail |
|---|---|
| Purpose | Answer "which projects are safe?" in one scan |
| Data | Project name, stack, status, last result timestamp, duration, receipt ID, next run |
| States | Empty, loading (skeleton rows), error (retry), filtered-empty, many (pagination 50/page) |
| Actions | Open, copy CLI command, create project, filter by status/stack |
| Copy | Empty: "No projects yet. A project is one app you want to be able to rebuild." |
| Requirements | FR-019/020 (status), FR-023 (stack badges) |
| A11y | List semantics; status text included; row link is the project name |

**Sorting default:** failing first, then stale, then pending, then verified, then unknown; within group by last activity desc.

---

## S3 — Project overview

| Field | Detail |
|---|---|
| Purpose | The single screen a user opens during an incident |
| Data | Status, last receipt summary, checks, limitations, snapshot summary, next run, recent runs (5) |
| States | verified, failing, pending, stale, unknown, archived, loading, error |
| Actions | Run verify (copies CLI or triggers CI), view receipt, view snapshots, edit schedule, pause |
| Copy | Limitations block mandatory: "Database contents, secrets and live infrastructure are not included." |
| Requirements | FR-008/009/010/019/023; AC-011 |
| A11y | `role="status"` on the status card; checks as a definition list |

**Rule:** the word "verified" always links to the receipt that justifies it.

---

## S4 — Receipt detail

| Field | Detail |
|---|---|
| Purpose | Provide evidence and enable third-party verification |
| Data | Result, timestamps, duration, checks table, environment fingerprint, limitations, signature, key ID |
| States | default, verifying-offline (spinner), verification failed (invalid signature explanation), expired-retention |
| Actions | Download JSON, copy JSON, share (opt-in), verify offline, view snapshot |
| Copy | "This receipt records one verification run. It does not guarantee future availability." |
| Requirements | FR-008/021; AC-007 |
| A11y | Table headers; signature in `<code>`; copy announces success |

---

## S5 — Snapshot detail

| Field | Detail |
|---|---|
| Purpose | Show what was captured and what was excluded |
| Data | Digest, size, object count, source commit, created by (token kind), exclusions, warnings, linked receipts |
| States | complete, failed, uploading (rare in UI), loading |
| Actions | Verify, export, copy digest, download bundle (managed only) |
| Copy | "Excluded by default: `.env*`, `node_modules`, build output, files > 100 MB." |
| Requirements | FR-003/004/005/012 |
| A11y | Digest copy button has accessible name including the value prefix |

---

## S6 — Drift

| Field | Detail |
|---|---|
| Purpose | Explain why the next verification may differ |
| Data | Changed fields with before/after, severity, last verified timestamp, manifest diff |
| States | no drift, low/medium/high drift, no baseline (no snapshot yet) |
| Actions | Create snapshot, view manifest diff, dismiss (per change, not globally) |
| Copy | "Drift is expected after changes. It is not a failure; it is a reason to re-verify." |
| Requirements | FR-010; AC-009 |
| A11y | Diff not conveyed by color alone; `+`/`−` prefixes |

---

## S7 — Project settings

| Field | Detail |
|---|---|
| Purpose | Configure manifest, storage, schedule, danger zone |
| Data | Manifest editor (YAML with schema validation), storage binding, cadence, retention, members |
| States | clean, dirty (unsaved), invalid (line errors), saving, saved |
| Actions | Save, validate, reset, test storage, pause schedule, archive, delete |
| Copy | Storage: "Your bucket is the durable copy. Permahub only stores metadata." |
| Requirements | FR-001/002/004/009/022 |
| A11y | Editor has a plain-text fallback; errors linked to lines |

**Rule:** changing the manifest never silently changes the verification image or checks; show a diff and require confirmation.

---

## S8 — Tokens

| Field | Detail |
|---|---|
| Purpose | Connect CI and agents safely |
| Data | Token name, kind, scopes, project, expiry, last used, creator |
| States | empty, active, expiring (<7 days), revoked |
| Actions | Create, revoke, copy once, view scopes |
| Copy | "Agents cannot restore, export, delete, or change billing." |
| Requirements | FR-016/024; AC-010 |
| A11y | Token value shown once with a warning and a copy button; never in the DOM after dismissal |

---

## S9 — Activity / audit

| Field | Detail |
|---|---|
| Purpose | Answer "who did what, when" |
| Data | Actor, action, object, time, request ID, IP hash (owner only) |
| States | empty, loading, filtered-empty, export (owner) |
| Actions | Filter by actor/action/date, export CSV (owner, enterprise) |
| Copy | "Verification results are recorded even when they fail." |
| Requirements | FR-017 |
| A11y | Timeline as a table on desktop, list on mobile |

---

## S10 — Billing

| Field | Detail |
|---|---|
| Purpose | Change plan without fear of data loss |
| Data | Plan, usage (projects, seats, verifications, storage), next invoice, payment method |
| States | trialing, active, past_due, canceled, expired |
| Actions | Upgrade, downgrade, update card, download invoices, cancel |
| Copy | "Downgrades apply at the end of the period. Projects over the limit become read-only; nothing is deleted." |
| Requirements | FR-018 |
| A11y | Usage as text + progress bars with accessible values |

---

## S11 — Public receipt (`/r/:id`)

| Field | Detail |
|---|---|
| Purpose | Let someone without an account verify a claim |
| Data | Result, project slug (or "redacted"), timestamps, checks, environment, digest, issuer key, limitations |
| States | valid, invalid signature, expired retention, not found, private |
| Actions | Verify in browser (WASM), download JSON |
| Copy | "Verified locally in your browser. No data was sent to Permahub." |
| Requirements | FR-021 |
| A11y | Works without JS for the static fields; verify button is progressive enhancement |

---

## S12 — Empty / error / offline states

| State | Screen behaviour |
|---|---|
| Control plane offline | Banner: "Status may be stale. Restore and export still work from the CLI." Project pages show last cached data with timestamp |
| No JS | Public receipt shows static fields; app shows a message with CLI commands |
| 404 project | "Project not found or you do not have access." No distinction (anti-enumeration) |
| 403 role | "Your role can view receipts but not run verification." + who to ask |
| 429 | "Too many requests. Try again in {n}s." |
| 5xx | "Permahub could not complete this request. Request ID {id}." + retry |

---

## Screen-to-requirement map

| Screen | Requirements |
|---|---|
| S1 | — |
| S2 | FR-019, FR-020, FR-023 |
| S3 | FR-008, FR-009, FR-010, FR-019, FR-023 |
| S4 | FR-008, FR-021 |
| S5 | FR-003, FR-004, FR-005, FR-012 |
| S6 | FR-010 |
| S7 | FR-001, FR-002, FR-004, FR-009, FR-022 |
| S8 | FR-016, FR-024 |
| S9 | FR-017 |
| S10 | FR-018 |
| S11 | FR-021 |
| S12 | FR-013 (error taxonomy) |
