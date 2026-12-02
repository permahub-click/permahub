# Information Architecture

## 1. Product surfaces

| Surface | Primary job | Priority |
|---|---|---|
| CLI | Do the work: init, snapshot, verify, restore, export | P0 |
| CI Action | Run verification where code runs | P0 |
| Web console | Answer "is it safe?", review receipts, manage settings | P1 |
| MCP | Let agents operate safely | P1 |
| Public receipt page | Let a third party verify one receipt | P2 |

**Principle:** the web console is a *read-and-configure* surface; it is not required for recovery.

---

## 2. Sitemap

```text
/                              → redirect to /app or marketing
/signin, /signup
/app
├── /app/projects              → project list (default)
│   ├── /app/projects/new
│   └── /app/projects/:slug
│       ├── overview           → status, last receipt, next steps
│       ├── snapshots          → list + detail (digest, size, source commit)
│       ├── receipts           → list + detail
│       ├── drift              → changes since last verified snapshot
│       └── settings           → manifest, storage, schedule, danger zone
├── /app/activity              → audit timeline (workspace)
├── /app/team                  → members, roles, invites
├── /app/tokens                → CI/agent tokens
├── /app/billing               → plan, usage, invoices
└── /app/settings              → workspace, security, AI features
/r/:receipt_id                 → public receipt (if shared)
/verify                        → paste/upload a receipt to verify locally in-browser
```

---

## 3. Navigation model

**Desktop**
- Left rail: Projects, Activity, Team, Tokens, Billing, Settings.
- Top bar: workspace switcher, search (projects), "New project".
- Project page: tabs (Overview, Snapshots, Receipts, Drift, Settings).

**Mobile (read-only priority)**
- Bottom nav: Projects, Activity, Settings.
- Project status cards; actions deep-link to CLI instructions.

**Keyboard**
- `g p` projects, `g a` activity, `n` new project, `/` search, `?` shortcuts.
- Focus order follows visual order; no focus traps outside dialogs.

---

## 4. Core objects and their pages

| Object | List | Detail | Primary action |
|---|---|---|---|
| Project | status, last verified, stack | overview + tabs | Snapshot (CLI), Verify |
| Snapshot | digest, size, created, source commit | objects summary, manifest, warnings | Verify, Export |
| Receipt | result, duration, category | checks, environment, signature, verify | Copy link, Download, Verify |
| Drift | severity, changes | diff view | Re-snapshot |
| Token | kind, scopes, expiry | usage, revoke | Create/revoke |
| Member | role, last active | permissions | Change role/remove |

---

## 5. Roles and visibility

| Area | Owner | Member | Viewer |
|---|---|---|---|
| Projects list | ✓ | ✓ | ✓ |
| Snapshot/verify buttons | ✓ | ✓ | hidden (CLI instructions) |
| Receipts | ✓ | ✓ | ✓ |
| Drift | ✓ | ✓ | ✓ |
| Settings/manifest | ✓ | ✓ | read-only |
| Team | ✓ | read | — |
| Tokens | ✓ | own | — |
| Billing | ✓ | — | — |
| Danger zone | ✓ | — | — |

---

## 6. Empty states

| Screen | Empty state copy | Action |
|---|---|---|
| Projects | "No projects yet. A project is one app you want to be able to rebuild." | "Set up with CLI" (copy command) |
| Snapshots | "No snapshots. Create one with `permahub snapshot`." | Copy command |
| Receipts | "No verifications yet. Run `permahub verify` or enable the GitHub Action." | Copy command / "Open setup guide" |
| Drift | "No drift. The last snapshot matches your declared inputs." | — |
| Activity | "Nothing yet. Actions appear here as they happen." | — |
| Tokens | "No tokens. CI tokens are created automatically by the GitHub Action." | "Create token" |

---

## 7. Search and filtering

- Projects: by name/slug; filters `status`, `stack`, `overdue`.
- Receipts: by result, category, date range, snapshot digest.
- Activity: by actor, action, date.
- Global search does **not** search code or file names (privacy by design).

---

## 8. Notifications and inbox

| Channel | Events | Default |
|---|---|---|
| Email | verification failed, first pass after failure, trial ending, key rotation | On |
| Slack/webhook | same + drift high | Off until configured |
| In-app | all audit-visible events | On |
| Agent | tool responses only; no push | n/a |

**Rate limiting:** max one failure email per project per hour; digest for repeated failures.

---

## 9. Public receipt page (`/r/:id`)

- Shows: project slug (or redacted), result, timestamp, duration, environment, checks (names + pass/fail), snapshot digest, issuer key ID, limitations.
- Does **not** show: source code, repo URL, env names, logs, workspace members.
- "Verify in your browser" runs the open verifier locally (WASM) — no upload.
- Sharing is opt-in per receipt; default private.

---

## 10. IA decisions and rationale

| Decision | Rationale |
|---|---|
| Project-first, not snapshot-first | Matches mental model and pricing unit |
| Receipts as first-class objects | The receipt is the product's evidence |
| No code browser | Privacy and scope; the Git host already does this |
| CLI instructions everywhere | The product is local-first; the UI should teach the command |
| Public receipt page separate from app | Third parties have no account |
| No global search over content | Avoids indexing sensitive data |
