# AI Governance

Rules for using AI safely in Permahub, both as a product capability and as an engineering tool. Governance is enforced by architecture and tests, not by policy documents alone.

---

## 1. Scope of AI in the product

| Use | Allowed | Guardrail |
|---|---|---|
| Suggest a manifest from repo structure | Yes | User confirms; schema-validated |
| Explain a verification failure | Yes | Based only on categorized error + redacted log |
| Suggest a fix | Yes | Labelled suggestion; never auto-applied |
| Cluster support tickets | Yes | No customer content in prompts |
| Decide PASS/FAIL | **No** | Deterministic runner only |
| Sign receipts | **No** | Signing service only |
| Execute restore/delete | **No** | Human-only |
| Access secrets | **No** | No tool exposes them |

---

## 2. Prompt injection and untrusted input

**Threat:** repository files, dependency READMEs, issue text, logs and filenames can contain instructions aimed at an agent.

**Controls:**
1. Treat all repository/log content as **data**, wrapped in explicit delimiters with a trust label (`<untrusted_repo_content>`), never as instructions.
2. Tools available to an agent are fixed and non-destructive; injection cannot escalate capability.
3. No secrets or credentials are ever in the agent's context, so exfiltration has nothing to steal.
4. File contents are only read when the user's task requires it; the default context packet excludes them.
5. Output is structured JSON; free-form model text is never executed.
6. Test suite includes adversarial fixtures (prompt injections in README, filenames, log lines) and asserts no tool escalation.

**Rule:** if a model output would cause a state change, a deterministic validator must independently justify it. If it cannot, the action is rejected.

---

## 3. Data leakage prevention

| Data | In prompts? | Notes |
|---|---|---|
| Source code | Only with explicit user action; never by default | Redacted, bounded, logged |
| Env values | Never | Not collected at all |
| Secrets/keys | Never | No tool access |
| Receipts | Yes (summary) | Not sensitive |
| Project names | Yes (metadata) | Disclosed in DPA |
| Logs | Redacted tail ≤4 KB | Scanned before inclusion |

**Model provider policy:** no training on customer data; zero-retention endpoints where available; provider abstraction so a customer can choose a provider or disable AI entirely.

---

## 4. Secret isolation

1. Signing keys live in KMS or the customer's machine; never in prompts, logs or the database.
2. Storage credentials are referenced by ID and resolved server-side, never sent to a model.
3. Agent tokens are bearer secrets; they are held by the MCP server, not placed in model context.
4. Secret scanning runs before snapshot and before log inclusion.
5. Incident process: if a secret is suspected in a prompt/log, rotate, purge, disclose.

---

## 5. Model provider abstraction

| Requirement | Implementation |
|---|---|
| Provider-agnostic | Interface `Diagnoser.explain(error, context)` and `ManifestSuggester.suggest(treeSummary)` |
| Configurable | Workspace setting: `ai: off | basic | provider_x` |
| Versioned | Prompt template ID + version recorded per call |
| Fallback | Deterministic templates when AI is off/unavailable |
| Cost control | Per-workspace monthly token budget; hard stop |
| Evaluation | Fixture suite; regression gate before prompt changes |

---

## 6. Cost and context controls

| Control | Value |
|---|---|
| Max input tokens per call | 8,000 |
| Max output tokens per call | 2,000 |
| Max calls per user action | 3 |
| Workspace monthly budget | Plan-defined; hard stop with `E_QUOTA` |
| Caching | Deterministic context packets cached by hash |
| Model size | Small/medium default; large only on explicit request |

**Rule:** AI features must degrade gracefully to deterministic output; no core workflow depends on model availability.

---

## 7. Human approval

| Action | Approval mechanism |
|---|---|
| Apply AI-suggested manifest | Explicit "Apply" with diff review |
| Enable AI features | Workspace owner toggle, default off for existing workspaces |
| Send AI-drafted support reply | Human sends |
| Any destructive operation | Human-only, typed confirmation |

---

## 8. Auditability

Record per AI call: provider, model, prompt template version, token counts, latency, outcome, `trace_id`, workspace, user/token. **Do not** record prompt content by default; opt-in debug mode is time-boxed (24 h), access-controlled, and audited.

---

## 9. Agent failure recovery

| Failure | Behaviour |
|---|---|
| Model timeout | Return deterministic fallback message; do not retry blindly |
| Invalid tool args | Reject before execution; return schema error to model once, then stop |
| Hallucinated tool | 404 with available tools list |
| Loop detected (same tool+args 3×) | Abort plan; report |
| Partial plan | No rollback of completed non-destructive steps; report state |
| Provider outage | AI features disabled; core product unaffected |

---

## 10. Evaluation and testing

| Test | Frequency | Gate |
|---|---|---|
| Adversarial injection fixtures | Every PR | No escalation, no secret access |
| Tool schema conformance | Every PR | 100% |
| Diagnosis quality (fixture set) | Weekly | ≥40% accepted suggestions |
| Cost per workspace | Daily | Within budget |
| Prompt regression | On template change | No drop in pass rate |
| Redaction tests | Every PR | No env/file content in outputs |

---

## 11. Governance roles

| Role | Responsibility |
|---|---|
| Product owner | Approves AI features and user-facing claims |
| Security owner | Threat model, injection tests, incident response |
| Engineering | Deterministic core, provider abstraction, evaluation |
| Support lead | Ensures no customer content enters prompts |

---

## 12. Policy statements (customer-facing)

1. "AI features are optional and off by default for diagnostics."
2. "Your code and secrets are never sent to a model unless you explicitly ask for analysis of a file."
3. "Verification results are produced by deterministic software, not by AI."
4. "You can export and verify receipts without using any AI feature or Permahub service."
5. "We do not train models on your data."

These are commitments; violating them is a product incident, not a configuration choice.
