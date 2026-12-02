# AI-Centered Design Framework

**Premise:** AI changes this product in two places — *who operates it* (agents as first-class users) and *how it is built* (agents as contributors). It does **not** change what counts as proof. A receipt is still produced by deterministic code executing a real restore.

This framework is a reusable pipeline for any AI-assisted or agent-operated workflow in Permahub.

---

## 1. The ten-stage pipeline

```mermaid
flowchart LR
  C1[1 Context acquisition] --> C2[2 Compression]
  C2 --> C3[3 State representation]
  C3 --> C4[4 Planning]
  C4 --> C5[5 Tool selection]
  C5 --> C6[6 Permission evaluation]
  C6 --> C7[7 Execution]
  C7 --> C8[8 Verification]
  C8 --> C9[9 Recovery]
  C9 --> C10[10 Audit]
  C10 -.->|feedback| C1
```

| Stage | What happens | Where it runs | Deterministic? |
|---|---|---|---|
| 1 Context acquisition | Read repo shape, manifest, last receipts, failure history, env names | CLI local | Yes (read-only) |
| 2 Compression | Reduce to a bounded, structured "project continuity context" (≤4k tokens) | CLI/app | Yes (rules + summarizer) |
| 3 State representation | Canonical JSON: project, stack, last result, open failures, allowed actions | App | Yes (schema) |
| 4 Planning | Model proposes a sequence (e.g. fix lockfile, snapshot, verify) | Model | No |
| 5 Tool selection | Model chooses from a fixed tool list | Model | No |
| 6 Permission evaluation | Server checks token scopes, project allowlist, quotas, destructive intent | Server | Yes |
| 7 Execution | Deterministic tool runs (snapshot/verify/restore) | CLI/CI | Yes |
| 8 Verification | Real checks + receipt; model cannot override | Runner | Yes |
| 9 Recovery | On failure, categorized error → retry/suggest/fail closed | App | Yes (policy) |
| 10 Audit | Every step recorded with actor, tool, args hash, result | Server | Yes |

**Rule:** stages 2, 3, 6, 7, 8, 9, 10 are deterministic. Only 4 and 5 involve a model, and their output is a *proposal*, never a state change.

---

## 2. Layer separation

| Layer | Owns | Must never |
|---|---|---|
| **Model intelligence** | Language understanding, suggestions, explanations | Assert truth about verification, sign, delete |
| **Application orchestration** | Tool graph, retries, timeouts, state transitions | Trust model output as input without validation |
| **Domain logic** | Invariants, PASS/FAIL rules, receipt issuance | Depend on model availability |
| **Tool execution** | Sandboxed commands, file access, network policy | Run outside sandbox |
| **External side effects** | Storage writes, CI dispatch, alerts | Happen without idempotency + permission |
| **Human authorization** | Destructive actions, spend, key operations | Be delegated to an agent |

---

## 3. Context engineering

### 3.1 Context packet (the only thing an agent needs)

```json
{
  "project": {"id":"prj_x","slug":"api","stack":"node","runtime":"node 22"},
  "manifest_summary": {"build":"bun run build","smoke":2,"services":["postgres"]},
  "continuity": {"status":"failing","last_result":"fail","failure_category":"dependency","last_pass_at":"2026-11-20T09:00:00Z"},
  "recent_changes": {"dependencies_added":2,"dependencies_removed":0,"env_names_added":1},
  "allowed_actions": ["snapshot.create","verify.run","receipt.get"],
  "limits": {"snapshots_per_day":5,"verify_timeout_s":1800}
}
```

**Rules:** no source code, no file contents, no env values, no logs beyond a redacted tail. The packet is generated deterministically from the database and manifest.

### 3.2 Compression strategy
1. Prefer structured fields over prose.
2. Summarize history to the last 3 results + trend.
3. Never include arbitrary repository text unless the task explicitly requires reading a file (and then treat it as untrusted data).
4. Hard cap: 4,000 tokens; truncate with an explicit `truncated: true` marker.

### 3.3 State representation
- Canonical JSON, schema-validated.
- Immutable snapshots of state (so a plan can be replayed).
- Explicit `unknown` rather than guessed values.

---

## 4. Planning and tool selection

- Tools are declared with JSON Schema inputs/outputs, idempotency semantics, and a `destructive` flag.
- The model receives the tool list *filtered by token scope*; it cannot see tools it cannot use.
- Plans are represented as an ordered list of `{tool, args, rationale}`; the application validates each step before execution.
- Maximum plan length: 8 steps; maximum retries: 2 per step; global time budget: 10 minutes.
- If a step fails with a non-retryable category, the plan stops and returns the categorized error.

---

## 5. Permission evaluation (deterministic gate)

```text
allow(tool, args, token):
  tool ∈ token.scopes
  AND args.project ∈ token.projects (or token.project == args.project)
  AND quota(tool, workspace) available
  AND NOT (tool.destructive AND token.kind == "agent")
  AND args validated against tool schema
  AND action allowed by workspace policy (e.g. verification disabled)
```

**Deny by default.** Every new tool starts denied for agent tokens until explicitly enabled.

---

## 6. Execution, verification, recovery

| Phase | Implementation | Failure handling |
|---|---|---|
| Execution | Local process or CI dispatch; sandboxed; timeouts | Categorized error, no partial state |
| Verification | Deterministic checks; receipt signed | FAIL is a valid outcome, not an exception |
| Recovery | Retry idempotent steps; otherwise stop and surface | Never "try random things" with side effects |

**Idempotency:** every mutation takes an idempotency key; repeated calls return the first result. Side effects (storage write, CI dispatch, alert) are recorded before/after with a dedupe key.

---

## 7. Audit and traceability

Every agent interaction records:
- `actor` (token ID, kind, workspace), `tool`, `args_hash` (not raw args if they may contain sensitive paths), `result`, `duration`, `plan_id`, `step_index`.
- Model metadata: provider, model ID, prompt template version, token counts — **not** the prompt content unless the workspace opts into debugging.
- A `trace_id` links model call → tool call → receipt.

**Immutability:** audit entries are append-only; no agent can delete or edit them.

---

## 8. Anti-patterns (explicitly forbidden)

1. Letting a model decide a verification result.
2. Letting an agent call `restore --force` or delete a project.
3. Passing raw repository content into a prompt without delimiters and trust labels.
4. Auto-applying a model-generated manifest without user confirmation.
5. Storing prompts containing customer code.
6. Using one shared agent token across workspaces.
7. Retrying a non-idempotent destructive action.
8. Hiding failures behind a friendly summary.

---

## 9. How AI changes development (not just the product)

| Activity | AI role | Guardrail |
|---|---|---|
| Stack detection rules | Suggest new detectors from issues | Human review + tests |
| Failure taxonomy | Cluster new failure messages | Deterministic mapping reviewed |
| Docs | Draft from schemas and tests | Generated docs checked against schema |
| Test generation | Propose edge cases | Failing test must fail for the right reason |
| Security review | Assist threat enumeration | Human sign-off; no auto-merge |
| Support | Draft responses | No access to customer content; human sends |

**Rule:** AI may increase the *rate* of engineering, but every artifact that affects trust (schema, receipt, verifier, verification logic) requires deterministic tests and human approval.

---

## 10. Evaluation

| Dimension | Metric | Target |
|---|---|---|
| Tool-call correctness | Valid schema / total calls | ≥99% |
| Plan completion | Plans finishing without human help | ≥70% for defined tasks |
| Unsafe attempts | Destructive calls blocked | 100% blocked |
| Context fidelity | Packet fields correct vs. source | 100% (deterministic) |
| Diagnosis usefulness | Suggested fix accepted | ≥40% |
| Latency overhead | Model time per task | <5 s p50 |

Evaluation runs on a fixture suite of 30 synthetic projects; no customer data.
