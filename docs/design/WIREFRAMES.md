# Wireframes (low fidelity)

Implementation-ready layouts, not visual design. Dimensions target a 12-column grid, max content width 1120 px. Annotations reference requirements.

---

## W1 — Projects list (default)

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ p/ permahub   [Workspace ▾]                    Search projects…   [+ New]    │
├────────────┬─────────────────────────────────────────────────────────────────┤
│ Projects ● │  Projects                                         [All ▾][Stack ▾]│
│ Activity   │  ┌───────────────────────────────────────────────────────────┐  │
│ Team       │  │ ● api-service            Node 22 · Postgres               │  │
│ Tokens     │  │   Verified 2h ago · 6m 12s · receipt 01JQ…    [⋯]          │  │
│ Billing    │  └───────────────────────────────────────────────────────────┘  │
│ Settings   │  ┌───────────────────────────────────────────────────────────┐  │
│            │  │ ● client-portal         Next 15 · Postgres                │  │
│            │  │   Failing — dependency · 12m ago · receipt 01JQ…  [⋯]     │  │
│            │  └───────────────────────────────────────────────────────────┘  │
│            │  ┌───────────────────────────────────────────────────────────┐  │
│            │  │ ○ billing-worker        Python 3.12                        │  │
│            │  │   Not verified yet · snapshot 01JQ…               [⋯]     │  │
│            │  └───────────────────────────────────────────────────────────┘  │
│            │                                                                 │
│            │  No projects? Run: npx permahub init                            │
└────────────┴─────────────────────────────────────────────────────────────────┘
```

**Annotations:** status dot + label + timestamp (never color alone); receipt link; overflow menu (Open, Copy CLI, Settings, Archive). Empty state includes the command.

---

## W2 — Project overview (verified)

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ← Projects / api-service                          [Run verify]  [⋯]         │
│ Overview  Snapshots  Receipts  Drift  Settings                                │
├──────────────────────────────────────────────────────────────────────────────┤
│  ┌────────────────────────────────┐  ┌───────────────────────────────────┐  │
│  │ ● VERIFIED                     │  │ Next scheduled                    │  │
│  │ Last verified 2h ago           │  │ Mon 09:00 UTC (in 5d)             │  │
│  │ 6m 12s · 3 of 3 checks passed  │  │ [Pause] [Edit schedule]           │  │
│  │ Receipt 01JQ…  [View] [Copy]   │  └───────────────────────────────────┘  │
│  └────────────────────────────────┘                                         │
│                                                                              │
│  What was verified                                                           │
│  ✓ Integrity   ✓ Build (bun run build)   ✓ Smoke (healthcheck)               │
│                                                                              │
│  Not included                                                                │
│  · Database contents  · Secrets/env values  · Live infrastructure            │
│                                                                              │
│  Snapshot  01JQ…  sha256:abab…  ·  184 MB  ·  commit 0123456  [Details]      │
│                                                                              │
│  Recent runs                                                                 │
│  ┌───────────────────────────────────────────────────────────────────────┐  │
│  │ PASS  2h ago    6m12s   manual     receipt 01JQ…                       │  │
│  │ PASS  8d ago    5m58s   schedule   receipt 01JP…                       │  │
│  │ FAIL  9d ago    2m04s   schedule   dependency — lockfile mismatch       │  │
│  └───────────────────────────────────────────────────────────────────────┘  │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Annotations:** status, evidence, limitations, next action. The limitations block is mandatory (PRD-AC-011).

---

## W3 — Receipt detail

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ← Receipts / 01JQ…                                        [Download] [Share] │
├──────────────────────────────────────────────────────────────────────────────┤
│  ✓ PASS · 6m 12s · 2026-12-02 10:04:12 UTC                                   │
│  Project api-service · snapshot sha256:abab… · commit 0123456                 │
│                                                                              │
│  Checks                                                                      │
│  ┌──────────────────┬────────┬──────────┬──────────────────────────────────┐│
│  │ Check            │ Result │ Duration │ Command                          ││
│  ├──────────────────┼────────┼──────────┼──────────────────────────────────┤│
│  │ Integrity        │ ✓ pass │ 1.2s     │ —                                ││
│  │ Build            │ ✓ pass │ 3m 00s   │ bun run build                    ││
│  │ Smoke            │ ✓ pass │ 30s      │ node dist/healthcheck.js         ││
│  └──────────────────┴────────┴──────────┴──────────────────────────────────┘│
│                                                                              │
│  Environment  node:22-bookworm@sha256:cdcd… · linux/x64 · bun 1.4.5          │
│  Limitations  Database state not captured · Smoke checks project-defined     │
│                                                                              │
│  Signature  ed25519 · key test-key-1 · [Verify offline] [Copy JSON]          │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## W4 — Failure state (project overview)

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ● FAILING  ·  Dependency  ·  12m ago                    [View receipt]       │
│                                                                              │
│  What happened                                                               │
│  Dependency install failed: lockfile requests lodash@4.17.21 but registry    │
│  resolved 4.17.22. Verification stopped before build.                        │
│                                                                              │
│  What passed          Integrity ✓                                           │
│  What did not run     Build, Smoke                                          │
│                                                                              │
│  Suggested fix                                                               │
│  Update the lockfile and create a new snapshot:                              │
│    bun install && permahub snapshot && permahub verify                       │
│                                                                              │
│  [Copy diagnostics]  [Open drift]  [Ask AI (off by default)]                 │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Annotations:** category, cause, not-run list, one command, no false reassurance.

---

## W5 — Snapshots list + detail drawer

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Snapshots                                             [How to snapshot]      │
│ ┌────────────────────────────────────────────────────────────────────────┐  │
│ │ 01JQ…  sha256:abab…  184 MB  2h ago    commit 0123456   PASS   [⋯]     │  │
│ │ 01JP…  sha256:cdcd…  181 MB  8d ago    commit fedcba9   PASS   [⋯]     │  │
│ └────────────────────────────────────────────────────────────────────────┘  │
│                                                                              │
│  Drawer: 01JQ…                                                               │
│  Objects 2,431 · Excluded 2 (`.env`, `dist/`) · Warnings 0                   │
│  [Verify this snapshot] [Export] [Copy digest]                               │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## W6 — Drift

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Drift since last verified snapshot (8d ago)              Severity: ● High    │
│                                                                              │
│  Build command      bun run build  →  bun run build:prod        [changed]    │
│  Env names          - STRIPE_KEY                                [removed]    │
│  Dependencies       + 2 added, 0 removed, 14 patch updates      [changed]    │
│  Runtime            node 22.12.0  →  node 22.13.0               [changed]    │
│                                                                              │
│  [Create snapshot]  [View manifest diff]                                     │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## W7 — Onboarding / empty project

```
┌──────────────────────────────────────────────────────────────────────────────┐
│  Set up your first project                                                   │
│                                                                              │
│  1  Install                                                                  │
│     npx permahub init                                    [Copy]              │
│                                                                              │
│  2  Snapshot                                                                 │
│     npx permahub snapshot                                [Copy]              │
│                                                                              │
│  3  Verify                                                                   │
│     npx permahub verify                                  [Copy]              │
│                                                                              │
│  Prefer CI?  [Add GitHub Action]   Read the 3-minute guide →                 │
│                                                                              │
│  Nothing is uploaded until you run snapshot. No account required.            │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## W8 — Tokens / agent connection

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Tokens                                                        [+ Create]     │
│ ┌────────────────────────────────────────────────────────────────────────┐  │
│ │ ci-github-api-service   CI    snapshot,verify   expires in 6h   [Revoke]│ │
│ │ claude-code-maya        Agent snapshot,verify   api-service     [Revoke]│ │
│ └────────────────────────────────────────────────────────────────────────┘  │
│                                                                              │
│  Connect an agent                                                            │
│  Scope: [api-service ▾]  Permissions: [✓ snapshot] [✓ verify] [ ] export     │
│  Expires: [90 days ▾]                                  [Create token]        │
│                                                                              │
│  Agents cannot restore, export, delete, or change billing.                   │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## W9 — Public receipt page

```
┌──────────────────────────────────────────────────────────────────────────────┐
│  Permahub receipt                                        [Verify in browser] │
│  ✓ PASS · api-service · 2026-12-02 10:04 UTC · 6m 12s                        │
│                                                                              │
│  Checks: Integrity ✓ · Build ✓ · Smoke ✓                                     │
│  Snapshot: sha256:abab…   Issuer key: test-key-1                             │
│  Limitations: database state not captured; smoke checks project-defined      │
│                                                                              │
│  This receipt proves a restore was executed and its checks passed.           │
│  It is not a warranty of future availability.                                │
└──────────────────────────────────────────────────────────────────────────────┘
```

---

## Responsive behaviour

| Breakpoint | Layout |
|---|---|
| ≥1200 px | Left rail + 1120 px content |
| 768–1199 px | Collapsible rail (icons), content fluid |
| <768 px | Bottom nav; cards stack; tabs become a select; actions move to a sticky footer |

**Mobile rule:** destructive actions are hidden behind the desktop/CLI path; mobile is for checking status during an incident, not restoring.
