# Agent Interaction Model

Defines what agents can observe, execute, and never do; how permissions are scoped; and how humans stay in control of irreversible actions.

---

## 1. Actors

| Actor | Identity | Trust | Typical client |
|---|---|---|---|
| Human member | User session | High | Web/CLI |
| CI pipeline | CI token (short-lived) | Medium | GitHub Actions/GitLab CI |
| Coding agent | Agent token (scoped) | Low-medium | Claude Code/Cursor/custom via MCP |
| Ops automation | Service token | Medium | Internal scripts |
| Third-party verifier | None (public key) | None needed | Verifier CLI |

---

## 2. Capability matrix

| Action | Human | CI | Agent | Notes |
|---|---|---|---|---|
| Read project status | ✓ | ✓ | ✓ | |
| Read receipts | ✓ | ✓ | ✓ | Public receipt share optional |
| Create snapshot | ✓ | ✓ | ✓* | *Allowlisted project, quota |
| Trigger verification | ✓ | ✓ | ✓* | |
| Read failure details | ✓ | ✓ | ✓ | Redacted logs only |
| Export bundle | ✓ | ✓ | — | Can exfiltrate; human only |
| Restore | ✓ | — | — | Destructive to a target dir |
| Create/revoke tokens | ✓ | — | — | |
| Change manifest | ✓ | — | propose only | Agent may suggest a diff |
| Change plan/billing | ✓ | — | — | |
| Delete project/snapshot | ✓ | — | — | Human + confirmation |
| Rotate signing key | ✓ | — | — | Human + re-auth |

---

## 3. What agents may observe

- Project metadata (slug, stack, runtime, service names).
- Manifest **structure** (commands, env var **names**, cadence).
- Continuity status and receipt summaries (result, category, duration, timestamps).
- Redacted failure messages and a bounded log tail (≤4 KB) after server-side redaction.
- Allowed-actions list and quotas.

**Never:** source code, file contents, env values, raw logs, other tenants' data, signing keys, storage credentials.

---

## 4. What requires human approval

| Action | Approval |
|---|---|
| Restore into an existing directory | Typed confirmation (`--force` + project slug) |
| Delete project or snapshot | Re-auth + typed confirmation |
| Rotate/revoke signing key | Re-auth + email confirmation |
| Change plan / spend | Billing UI only |
| Install/authorize an agent | Workspace owner OAuth consent |
| Grant agent `snapshot` scope | Explicit toggle per project |

**Rule:** agents cannot manufacture approval. Approval tokens are bound to a specific action hash and expire in 5 minutes.

---

## 5. Token design

| Property | CI token | Agent token |
|---|---|---|
| Format | 256-bit opaque, `phb_ci_…` prefix | 256-bit opaque, `phb_ag_…` |
| Lifetime | ≤24 h (auto-issued per job) | ≤90 days, revocable |
| Scope | one project: snapshot, verify, receipt:read | one or more projects: snapshot, verify, receipt:read |
| Destructive | none | none |
| Storage | SHA-256 hash | SHA-256 hash |
| Rotation | automatic per run | manual + expiry warning |

**Least privilege:** tokens are created for a project, not a workspace, whenever possible. Workspace-scoped tokens require owner approval and are flagged in audit.

---

## 6. Interaction flows

### 6.1 Agent checkpoint (safe path)
1. Agent reads `project.status` + `continuity` context.
2. Agent calls `snapshot.create` with idempotency key.
3. Snapshot runs; agent receives digest + warnings.
4. Agent optionally calls `verify.run`.
5. Agent reads receipt and reports: "Checkpoint created; restore verified in 6m12s" or "Verification failed: dependency — see receipt".

The agent never claims "your project is safe"; it reports what the receipt says.

### 6.2 Human recovery (destructive path)
1. Human invokes `permahub restore` (never agent).
2. CLI shows snapshot, commit, receipt status, target.
3. Requires `--force` if target exists; typed confirmation.
4. On success, writes `RESTORE.md` and prints receipt link.

### 6.3 Approval-required action (future)
1. Agent requests `restore.request` (not `restore`).
2. Server creates a pending approval with an action hash.
3. Human approves in CLI/web within 5 min.
4. A one-time execution token is issued to the requesting client only.

---

## 7. Interruption, retries, side effects

| Concern | Design |
|---|---|
| Interruption | Every long action is cancellable; cancellation is recorded; partial artifacts are not referenced |
| Retry | Idempotency key required; retries use the same key; server returns the original result |
| Timeouts | Tool-level (≤30 min verification), plan-level (10 min), client-level (configurable) |
| Side effects | Storage writes are idempotent by digest; CI dispatch deduped by `(project, snapshot, cadence)`; alerts deduped by `(project, category, day)` |
| Crash recovery | Jobs table + `FOR UPDATE SKIP LOCKED`; stale `running` runs are marked `failed/environment` after heartbeat timeout |

---

## 8. Agent-facing errors

```json
{
  "error": {
    "code": "E_QUOTA",
    "message": "Project has reached the snapshot limit for this plan.",
    "details": {"limit": 5, "used": 5, "resets_at": "2026-12-03T00:00:00Z", "upgrade_url": "..."},
    "retryable": false,
    "request_id": "req_..."
  }
}
```

Errors are actionable and never suggest an unsafe workaround. `retryable` is authoritative; agents must not retry when false.

---

## 9. Human control principles

1. **No autonomous spending.** No tool changes plans or buys storage.
2. **No autonomous deletion.** Deletion is human-only, always confirmed.
3. **No autonomous restore over live data.** Restore targets a new directory by default.
4. **Visible state.** Every agent action appears in the audit log and project timeline.
5. **Kill switch.** Workspace owner can disable agent access instantly; tokens are revoked and MCP sessions invalidated.
6. **Explainability.** Every rejection states the missing scope or policy, in machine-readable form.

---

## 10. What we deliberately do not build

- A general-purpose agent that can run arbitrary shell commands.
- Agent-initiated billing or key management.
- Agent-to-agent delegation of authority.
- A "trust the model" mode that skips verification.
