# UX Principles

These principles resolve design arguments. When two options conflict, the lower-numbered principle wins.

---

## 1. Proof before polish

**Means:** the interface exists to make verification legible, not to look sophisticated.
**Do:** show the receipt, the timestamp, what ran, what did not.
**Don't:** use a green check without a link to evidence.

## 2. One command to value

**Means:** a new user reaches a meaningful result (a passing receipt) with one obvious action.
**Do:** detect, prefill, and ask for confirmation only where a wrong guess is expensive.
**Don't:** require a 12-field YAML before the first snapshot.

## 3. Explicit state, never implied

**Means:** every object shows one of a small set of states, with a timestamp and a next action.
**Do:** `Verified 2h ago`, `Failing — dependency`, `Overdue`.
**Don't:** ambiguous "OK", "Synced", "Active".

## 4. Failure is the product

**Means:** the failure screen is more important than the success screen.
**Do:** category, cause, what was not verified, suggested fix, receipt link.
**Don't:** "Something went wrong."

## 5. Irreversible actions are slow

**Means:** restore-overwrite, delete, key rotation require friction proportional to damage.
**Do:** typed confirmation, diff preview, "restore to a new folder" default.
**Don't:** a single red button next to "Restore".

## 6. Progressive disclosure

**Means:** the default view answers "is it safe?"; depth is one click away.
**Do:** status → receipt → checks → raw logs.
**Don't:** show 20 environment fields on the project page.

## 7. Local-first, network-optional

**Means:** the UI never blocks recovery on a server.
**Do:** restore/export available from CLI with no login; web shows "service unavailable, recovery still works".
**Don't:** gate restore behind a session.

## 8. Plain language, precise claims

**Means:** no marketing vocabulary in operational surfaces.
**Do:** "Restore verified in 6m 12s. Database data was not included."
**Don't:** "Permanent. Immutable. Sovereign."

## 9. Low cognitive load under stress

**Means:** during an incident, the user is tired and scared.
**Do:** one primary action, copyable commands, no nested menus.
**Don't:** multi-step wizards during recovery.

## 10. Accessible by default

**Means:** WCAG 2.1 AA, keyboard-first, status conveyed by text + icon + color.
**Do:** focus rings, `aria-live` for run status, 4.5:1 contrast.
**Don't:** color-only status, motion-dependent feedback.

---

## 11. Tone

- Calm, specific, never cute during failures.
- Use the customer's nouns: project, snapshot, restore, receipt.
- Avoid "we"; say what the system did.
- Time is always relative + absolute on hover.

## 12. Copy patterns

| Situation | Pattern |
|---|---|
| Empty state | What this is + one action + what happens next |
| Loading | Phase name + elapsed time + cancel |
| Success | Result + duration + what was checked + receipt link |
| Failure | Category + cause + not-verified list + next action |
| Destructive | Consequence + scope + typed confirmation |
| Quota | Current usage + limit + reset time + upgrade link |

## 13. Anti-patterns

1. Dashboard vanity metrics (charts of snapshots without status).
2. Badge without timestamp.
3. "Verified" when only integrity was checked.
4. Modal-on-modal flows.
5. Hidden advanced settings that change verification semantics.
6. Auto-refresh that moves the user's focus during an incident.
7. AI summaries that replace the receipt.
