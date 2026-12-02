# User Flows

Each flow: entry point → intent → system response → loading → success → failure → recovery. Flows are written for implementation; copy is illustrative and must follow `UX-PRINCIPLES.md` §12.

---

## F1 — Onboarding (CLI-first)

| Step | Detail |
|---|---|
| Entry | Landing page "Start with one command" or docs |
| Intent | "Can I see if this works on my project?" |
| System | Shows `npx permahub init` (or install command); no signup required for local snapshot |
| Loading | Install output; detection progress |
| Success | Manifest created + "Detected: Node 22, bun, Postgres. 2 files will be excluded." + next command |
| Failure | Unsupported stack → supported list + "request support" link |
| Recovery | `--stack` override; manual manifest; docs link |

**Key constraint:** no account before first local snapshot. Signup happens when the user wants hosted receipts/scheduling.

---

## F2 — First snapshot

| Step | Detail |
|---|---|
| Entry | After init, or `permahub snapshot` |
| Intent | Capture a recoverable state |
| System | Validates manifest → secret scan → bundles → uploads → verifies read-back |
| Loading | Phase list with per-phase status: Scan, Bundle, Upload (n/m), Verify |
| Success | Snapshot ID, digest, size, exclusions, warnings; "Verify it restores" CTA |
| Failure | `E_SECRET` (file + rule, value redacted), `E_STORAGE` (auth/bucket), `E_QUOTA` |
| Recovery | Fix and re-run; idempotent by digest; no partial snapshot listed |

---

## F3 — First verification

| Step | Detail |
|---|---|
| Entry | Success screen, or CI Action |
| Intent | Prove the snapshot restores |
| System | Fetches bundle → verifies hashes → clean container → install → build → smoke |
| Loading | Live phase + elapsed time + "Cancel"; in CI, logs streamed |
| Success | **Receipt**: PASS, duration, checks, environment, limitations, signature; link |
| Failure | Category (dependency/build/smoke/timeout/environment), what passed, what did not, redacted tail, suggested action |
| Recovery | Fix → new snapshot → verify; receipt of failure retained |

**Copy rule:** never say "all good" if any declared check was skipped. Say "3 of 3 checks passed; database state not included."

---

## F4 — Scheduled verification

| Step | Detail |
|---|---|
| Entry | Project settings → schedule (or Action with cron) |
| Intent | Continuously know it still restores |
| System | Scheduler dispatches to CI at cadence; records run; alerts on outcome change |
| Loading | "Next run: Mon 09:00 UTC"; status badge `Verified 2h ago` |
| Success | Streak + trend; monthly evidence summary |
| Failure | Alert email/Slack after 1 failure; "Overdue" if no run in 2× cadence |
| Recovery | "Run now" from CLI/Action; pause schedule; investigate drift |

---

## F5 — Real recovery (incident)

| Step | Detail |
|---|---|
| Entry | Incident; engineer runs `permahub restore` |
| Intent | Get a working project back, fast |
| System | Lists snapshots with receipt status; default latest PASS; shows target and commit |
| Loading | Verify → extract → restore, with per-object progress |
| Success | Restored to new dir + `RESTORE.md` + receipt link + "start the app" instructions |
| Failure | `E_INTEGRITY` → nothing written; `E_NOT_FOUND` → choose another snapshot |
| Recovery | Try previous PASS snapshot; export from another machine; contact support |

**Safety:** refuses non-empty target without `--force`; prints exactly what will be overwritten.

---

## F6 — Handover export (agency)

| Step | Detail |
|---|---|
| Entry | Project → Export, or CLI |
| Intent | Give a client/contractor a rebuildable package |
| System | Builds archive + receipts + RESTORE.md + checksums |
| Loading | Packaging progress; estimated size |
| Success | Download link (24 h) + SHA-256 + "recipient needs no account" |
| Failure | Snapshot incomplete/corrupt → choose another snapshot |
| Recovery | Re-export; verify checksums on receipt |

---

## F7 — Failure diagnosis

| Step | Detail |
|---|---|
| Entry | Alert or red status |
| Intent | Understand what broke and fix it |
| System | Receipt detail: category, phase, command, redacted tail, environment, drift since last pass |
| Loading | n/a |
| Success | Actionable cause ("`sharp` requires libvips; image lacks it") |
| Failure | Unknown category → "Copy diagnostics" bundle (redacted) |
| Recovery | Suggested command; link to docs; "Ask AI" (optional, off by default) |

---

## F8 — Agent authorization

| Step | Detail |
|---|---|
| Entry | Settings → Tokens → "Connect an agent" |
| Intent | Let an agent checkpoint/verify safely |
| System | Explains scopes; project allowlist; read-only default; expiry |
| Loading | Token creation |
| Success | Token shown once + MCP config snippet + audit entry |
| Failure | Owner-only; MFA required |
| Recovery | Revoke instantly; kill switch per workspace |

---

## F9 — Billing and plan change

| Step | Detail |
|---|---|
| Entry | Billing or quota error |
| Intent | Upgrade/downgrade without losing data |
| System | Shows usage vs limits; proration; what changes |
| Loading | Provider redirect |
| Success | Plan active; limits updated immediately on upgrade; at period end on downgrade |
| Failure | Payment failure → grace period 14 days; banner |
| Recovery | Update card; contact support; export data anytime |

---

## F10 — Key and security

| Step | Detail |
|---|---|
| Entry | Settings → Security |
| Intent | Rotate keys, review sessions, revoke tokens |
| System | Explains consequences; requires re-auth; audits |
| Loading | Rotation progress |
| Success | New key ID; old receipts remain verifiable; key history published |
| Failure | Re-auth failure; abort with no change |
| Recovery | Retry; support with identity verification (no key recovery) |

---

## F11 — Deletion

| Step | Detail |
|---|---|
| Entry | Project settings → Danger zone |
| Intent | Remove a project |
| System | Shows what will be deleted (metadata, managed bundles, receipts) vs kept (customer bucket, exports) |
| Loading | Soft delete immediate |
| Success | Project hidden; purge scheduled; confirmation email |
| Failure | Legal hold / billing issue → explains |
| Recovery | Restore within 24 h (soft delete window); after that, only from customer storage/export |

---

## Flow invariants

1. No destructive action without a preview of scope.
2. Every failure names a next action.
3. Every success links to evidence.
4. Every flow works with keyboard only.
5. Every flow has a CLI equivalent except billing/team management.
