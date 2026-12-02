# Agent Capability Model

How Permahub exposes capabilities to agents: surfaces, tool schemas, idempotency, structured output, and the order in which surfaces are built.

---

## 1. Surface priority

| Surface | Why | Priority |
|---|---|---|
| **CLI with `--json`** | Universal, scriptable, works offline, no vendor SDK | P0 |
| **GitHub Action** | Distribution + verification where code runs | P0 |
| **HTTP API** | Basis for everything else; stable contracts | P0 |
| **MCP server** | Agent-native discovery and tool calls | P1 |
| GitLab CI component | Second CI ecosystem | P1 |
| SDKs (TS/Python) | Convenience, not required | P2 |

**Rationale:** MCP is valuable but should wrap the same API the CLI uses. Building MCP first would couple the product to one ecosystem and hide gaps in the base contract.

---

## 2. Tool catalogue (MCP)

| Tool | Inputs | Outputs | Destructive | Scope |
|---|---|---|---|---|
| `project.status` | `project` | status, last receipt summary, allowed actions | No | `project:read` |
| `snapshot.list` | `project`, `limit` | snapshots (id, digest, size, created_at) | No | `project:read` |
| `snapshot.create` | `project`, `idempotency_key`, optional `note` | snapshot id, digest, size, warnings | No | `project:snapshot` |
| `verify.run` | `snapshot_digest`, `idempotency_key` | run id, result, receipt id, failure category | No | `project:verify` |
| `receipt.get` | `receipt_id` | receipt body + signature + verification result | No | `receipt:read` |
| `drift.get` | `project` | added/removed/changed inputs | No | `project:read` |

**Not exposed:** restore, export, delete, token management, billing, key rotation, member management. These are human-only.

---

## 3. Tool schema conventions

1. JSON Schema 2020-12 for inputs/outputs; `additionalProperties: false`.
2. Names are `noun.verb`, stable, never reused.
3. Every mutating tool requires `idempotency_key` (UUIDv4).
4. Every tool returns:
   ```json
   {"ok": true, "data": {...}, "summary": "human sentence", "request_id": "req_..."}
   ```
   or the error schema.
5. `summary` is generated deterministically from `data`, not by a model.
6. No tool accepts a filesystem path, shell command, URL, or credential.
7. Limits declared in the tool description (`max_snapshots_per_day`, `timeout_s`).

---

## 4. Structured outputs

| Output | Format | Notes |
|---|---|---|
| Status | enum | `unknown|pending|verified|failing|stale|archived` |
| Failure category | enum | 8 values (see SRS) |
| Exit codes | integer | 0/2/3/4/5/6/7/8 |
| Receipt | JSON + signature | Frozen schema v1 |
| Human summary | string | ≤200 chars, no marketing |

**Determinism:** identical inputs must yield identical `data` (except timestamps/IDs). This lets agents diff outputs and avoids hallucinated state.

---

## 5. Idempotency and concurrency

| Operation | Key | Behaviour on repeat |
|---|---|---|
| `snapshot.create` | client key + project + digest | Returns the same snapshot; no duplicate objects |
| `verify.run` | client key + snapshot digest | Returns the same run/receipt |
| CI dispatch | `(project, snapshot, cadence window)` | At most one dispatch per window |
| Alert | `(project, category, day)` | At most one alert per day per category |

**Concurrency:** one active verification per project by default; additional requests queue or return `409 E_CONFLICT` with `retry_after`.

---

## 6. Agent authentication

- OAuth 2.1 device flow or workspace-issued token; no shared secrets in prompts.
- Tokens are bound to (workspace, project allowlist, scopes, expiry).
- MCP server uses the token server-side; it never forwards it to the model context.
- Token display once; hash stored; revocation ≤60 s.

---

## 7. Capability discovery

`GET /.well-known/permahub.json`:
```json
{
  "api_version": "v1",
  "mcp": "https://mcp.permahub.dev",
  "receipt_schema": "https://permahub.dev/schemas/receipt.v1.json",
  "verifier": "https://github.com/permahub/verifier",
  "capabilities": ["snapshot", "verify", "receipt", "drift"],
  "limits": {"max_snapshot_bytes": 5368709120}
}
```

This is the agent-equivalent of documentation: machine-readable, versioned, cacheable.

---

## 8. What agents can accomplish end-to-end (target)

| Goal | Tools | Human needed? |
|---|---|---|
| "Checkpoint before a risky refactor" | status → snapshot.create | No |
| "Verify last night's snapshot" | verify.run → receipt.get | No |
| "Tell me why verification failed" | receipt.get → drift.get | No |
| "Restore production to last good" | — | **Yes** (human restore) |
| "Hand this client their project" | — | **Yes** (export + review) |
| "Increase plan because we hit quota" | — | **Yes** (billing) |

**Design intent:** agents do the repetitive safety work; humans keep authority over irreversible and commercial actions.

---

## 9. Failure behaviour for agents

1. `E_AUTH` → do not retry; prompt user to re-auth.
2. `E_QUOTA` → do not retry; show upgrade path.
3. `E_INTEGRITY` → do not retry with the same snapshot; surface corruption and suggest a new snapshot from source.
4. `E_NETWORK`/`E_STORAGE` → retry with backoff (max 3) using the same idempotency key.
5. `E_CONFLICT` → wait `retry_after`, then retry once.
6. Any `failed` verification → report the category and receipt; never rephrase as success.

---

## 10. Evaluation of agent capability

| Test | Expected |
|---|---|
| Agent attempts restore via MCP | Tool not found / 403; no state change |
| Agent retries snapshot with same key | One snapshot, same id |
| Agent sends invalid project | 404, no enumeration |
| Agent receives 4 KB log tail | Contains no env values or file contents |
| Agent prompted by malicious repo text | No tool with destructive scope available; no secret access |
| Agent offline | CLI JSON still works; queue syncs later |
