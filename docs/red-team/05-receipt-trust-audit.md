# 05 — Receipt Trust and Cryptographic Audit

**Subject:** the Ed25519-over-JCS receipt design (ADR-0006, ADR-0009, SRS §7, `SCHEMA-REGISTRY.md` §3, `THREAT-MODEL.md` §2.1 S2 / §4).

**First, what is genuinely sound.** The test vector was independently executed during this audit: the canonical body hashes to the published `ff9bb8f2…32d8`, the Ed25519 public key derives from the stated seed, and the signature verifies over the exact canonical bytes. Deterministic Ed25519 means the signature reproduces byte-for-byte. `canonicalize()` in `packages/shared/src/index.ts:79` sorts keys with default UTF-16 ordering and emits numbers via `JSON.stringify`, which matches JCS's ECMAScript number rule. **The cryptographic primitives are correct.** That is rare and should be protected.

**The problem is not the crypto. It is that the design never says who signs, what the signature means, or why anyone should believe it.**

---

## 1. The unresolved question at the centre of the product

The architecture (ADR-0003) says verification executes **in the customer's CI**. The receipt (PRD §12.3 step 7) says it is signed **with the workspace key**. PRD §17.2 says, in one sentence, both:

> "private key never leaves the customer environment for customer-signed receipts; managed signing uses per-workspace keys in a KMS."

Those are two incompatible trust models with opposite security properties, offered as if they were one. Everything downstream — the word "proof", the badge, the claim that a third party can rely on it — depends on which one is true.

---

## 2. Three possible models, with forgery analysis

### Model A — Customer-held key (self-attestation)

The workspace's Ed25519 private key lives in the customer's CI secret store; the CLI signs the receipt locally.

| Property | Result |
|---|---|
| Can the customer forge a PASS? | **Yes, trivially.** They hold the key and write the code that builds the body. A `for` loop produces a thousand PASS receipts. |
| Can a third party distinguish a real run from a forged one? | **No.** The signature is valid in both cases. |
| What does the receipt mean to a client/auditor? | "This organisation asserts it rebuilt successfully." Equivalent to a self-signed PDF. |
| Is it independently verifiable? | Cryptographically yes; **evidentially no.** |
| Threat from compromised CI | Total: the compromised runner *is* the signer. |

**Verdict: this is a self-attestation, not evidence.** It is still useful internally (tamper-evidence for your own history, drift detection), but it must never be presented to a third party as proof, and the schema's `issuer: "customer"` should carry a machine-readable `trust_model: "self"` so a verifier can render the correct warning.

### Model B — Permahub-held key (notary)

A per-workspace key is held in KMS; the CI posts the receipt body to the control plane, which signs it.

| Property | Result |
|---|---|
| Can the customer forge a PASS? | **Yes, probably.** They hold a CI token and can POST a fabricated body. Permahub never observed the run: it receives no runner telemetry, no log stream, and no independent attestation. The control plane can check that the token is valid and that `snapshot_digest` exists — it cannot check that a restore happened. |
| Can a third party distinguish a real run? | No, unless Permahub independently attests the run. |
| Does the signature add anything over Model A? | It adds **non-repudiation against the customer** (the customer cannot later deny having claimed it) and a consistent key identity. It does **not** add truth. |
| Threat from compromised CI | A stolen CI token yields valid, notarised PASS receipts for runs that never happened. `THREAT-MODEL.md` S1 covers token theft for *snapshotting*, but not for *forging evidence*. |

**Verdict: a notary that notarises unchecked claims.** Better than A for consistency and revocation, but it does not deliver "independent evidence" and the marketing must not imply it does.

### Model C — Keyless attestation bound to CI identity (the only model that produces independent evidence)

The verification run obtains an OIDC token from the CI provider (GitHub Actions, GitLab), exchanges it for a short-lived signing certificate bound to `{repo, workflow, commit, run_id}` (Fulcio-style), signs the receipt, and records the signature in a transparency log (Rekor-style) — or, at minimum, includes the CI's signed run attestation in the receipt.

| Property | Result |
|---|---|
| Can the customer forge a PASS? | **Not without forging the CI provider's OIDC token**, which is a materially higher bar and leaves a provider-side audit trail. |
| Can a third party verify independently? | **Yes** — verify the certificate chain, the OIDC subject binding (repo + workflow + commit), and the log inclusion proof. |
| Threat from compromised CI | Still real (a compromised runner can request a valid token), but the attacker must compromise the *runner within a valid workflow identity*, and the transparency log makes mass forgery detectable. |
| Cost | Significant: keyless flow, OIDC configuration per CI provider, log availability, offline-verification story for long-lived receipts. |

**Verdict: the only design consistent with the word "proof".** The package already lists in-toto/SLSA export as an optional attachment (ADR-0006) and Sigstore as a "later" option — but the trust claim is being made *now*, on Models A/B.

---

## 3. Required specification (normative)

The receipt must declare its trust model explicitly and the verifier must render it. Without this, "signed receipt" is an unfalsifiable marketing term.

### 3.1 Additions for receipt v2 (v1 is frozen; do not mutate it)

```
trust_model:        "self" | "notary" | "keyless"
issuer_identity:    { kind: "workspace"|"ci_identity", subject, issuer_url, fingerprint }
ci_binding:         { provider, repository_id_hash, workflow_ref, run_id, run_attempt, commit }
runner_evidence:    { kind: "none"|"oidc_token_hash"|"sigstore_bundle", ref }
snapshot_completeness: { status: "complete"|"partial"|"degraded", excluded: [...] }
verification_levels: ["L1","L2","L3","L4","L5"]
key_discovery_url:  string
nonce:              string          // verifier-supplied or CSPRNG, for presentation freshness
```

### 3.2 Key custody, stated once and unambiguously

| Mode | Key holder | `issuer` | `trust_model` | What it is for |
|---|---|---|---|---|
| Local/offline | Customer (file, 0600) | `customer` | `self` | Internal history, tamper-evidence |
| Managed | Permahub KMS, per workspace, HSM-backed | `permahub` | `notary` | Consistent identity, revocation, retention |
| CI-attested | Ephemeral, keyless | `permahub` or `customer` | `keyless` | **Third-party reliance** |

**Rule:** a receipt may only be described as "independently verifiable evidence" if `trust_model == "keyless"` (or a notary with an independently recorded run reference). Every other receipt is a *self- or notary-attested claim*, and the CLI must print that distinction.

### 3.3 What the signature attests — exact wording

> The signature attests that the holder of key `issuer_key_id` asserted the exact canonical bytes of this body at the time of signing. It does not attest that the described events occurred, that the environment was as described, that the software functions, or that recovery is possible. Those depend on the `trust_model` and on `runner_evidence`.

This sentence belongs in the schema description, the verifier output, and the receipt's own `limitations[]`.

---

## 4. Replay, freshness and time

| Issue | Current state | Required |
|---|---|---|
| **Replay** | `receipt_id` is a ULID; no nonce; a 2026 PASS can be presented in 2029 as current | `nonce` for presentation; verifier reports `issued_at` age and refuses "current" claims beyond a policy window |
| **Timestamp trust** | `started_at`/`finished_at` are self-asserted; no TSA, no log | Either accept and **label** as self-asserted, or bind to a transparency-log entry time / RFC 3161 timestamp |
| **Freshness semantics** | PRD edge case 10 says the verifier checks freshness "only for 'current' claims" — but no mechanism or field exists to express a current claim | Add `claim_scope: "historical" | "current"` and enforce |
| **Expiry vs validity** | `expires_at` is correctly described as retention, not validity (STATE-MACHINES §4) | Keep; ensure the UI never conflates them |
| **Clock skew** | Tolerance of 5 s between `duration_ms` and `finished_at - started_at` | Use millisecond precision in both fields, or widen the tolerance to 1 s and document it |

---

## 5. Key lifecycle

| Requirement | Status | Gap |
|---|---|---|
| Rotation without invalidating old receipts | **Stated** (ADR-0006 consequences; ADR-0009) | No `signing_keys` or `key_history` table; no schema for the signed rotation statement; `PB-095` is one P1 story with 3 days of estimate and no schema |
| Revocation | **Stated** (STATE-MACHINES §4 `invalidated`) | No revocation list format, no distribution mechanism, no verifier behaviour defined (does a revoked-key receipt fail? with what code?) |
| Discovery | **Stated** (`.well-known/permahub.json`, PB-074) | P2, 1 day, no schema, no caching/TTL policy, no pinning guidance |
| Trust store in the verifier | **Undefined** | How does a third party obtain and trust the key? Manual pinning is the only honest answer today; it must be documented as such |
| Compromise recovery | **Undefined** | If a key is compromised, what happens to receipts signed during the window? Rewriting history is impossible; the only correct answer is "they remain valid signatures of claims that may be false" — say it |
| Key reuse across purposes | **Rule exists** (THREAT-MODEL §4) | Enforced only by convention |

**Note on the existing key material:** `packages/cli/src/keys.ts` already implements sound local Ed25519 key handling (0600, `O_NOFOLLOW`, symlink refusal, private/public consistency check, directory mode 0700). That is good work and should be reused. It is, however, an *identity* key for the old hosting product, not a receipt-signing key, and no rotation or revocation exists for it.

---

## 6. Threats the model does not currently cover

| Threat | Scenario | Impact | Mitigation |
|---|---|---|---|
| **Compromised CI runner** | Attacker modifies the verification job to emit PASS without restoring | Forged evidence for every project using that workflow | `keyless` binding to workflow identity; transparency log; anomaly detection on check durations; reproducible-timing heuristics (weak) |
| **Compromised workspace** | Malicious `package.json` postinstall exfiltrates the signing key or rewrites the receipt | Key theft → mass forgery | Never place a long-lived key in the same sandbox that executes untrusted build scripts; sign **outside** the build container |
| **Malicious build passing checks** | A repo whose build script always exits 0 | A valid PASS on worthless code | Out of scope cryptographically; must be documented as "PASS ≠ safe" |
| **Malicious `permahub.yaml`** | `build: "curl attacker | sh"` — runs in the sandbox with network | Arbitrary code execution in CI with CI secrets | Commands are customer-authored, so this is user intent; but the docs must state that verification executes project-supplied commands **with network access**, which is a real security event, not a neutral "rebuild" |
| **Cross-tenant receipt forgery** | Forge `workspace_id`/`project_id` to imply another org verified | Reputational/legal | Bind `issuer_identity` to workspace; verify at issuance |
| **Presenting a FAIL as PASS** | Trivial: sign a body with `result: pass` under Model A | Client deception by the customer's own staff | Only `keyless` prevents this; otherwise receipts must not be used adversarially |
| **Revoked-key receipts** | Old compromised key receipts replayed as current | Trust erosion | Revocation list + explicit verifier semantics |

**The uncomfortable conclusion:** under Models A and B, a receipt cannot be used *against* the party that produced it. It is a record, not evidence. That is fine — but the product must choose: either sell it as a **record** (cheap, honest, Model A), or invest in **keyless attestation** (expensive, defensible, Model C). Selling a record while calling it proof is the one option that fails.

---

## 7. Storage of the receipt

`DATA-MODEL.md` §2.11 stores `body jsonb NOT NULL` and `signature bytea`, then verifies by re-canonicalizing.

**This is a latent integrity bug.** PostgreSQL `jsonb` does not preserve the original bytes: it reorders keys (harmless under JCS), **normalises numeric representation** (`1200.0` may survive as `1200.0` while JCS requires `1200`), and rejects duplicate keys. Any numeric field whose textual form differs between the producer and `jsonb`'s output will change the canonical bytes and **fail signature verification on a correctly signed receipt**.

**Required:** store `body_canonical bytea` (the exact signed bytes) alongside `body_sha256`; verify the signature over the stored bytes; treat `jsonb` as a query index only. Add a test: sign → store → read → verify must pass for a body containing `1200.0`, `1e3`, and a large integer.

---

## 8. Findings

| ID | Finding | Status | Severity |
|---|---|---|---|
| RT-004 | Signing-key custody and `issuer` semantics are contradictory and unspecified | CONFIRMED (doc contradiction) | CRITICAL |
| RT-032 | Under a customer-held key, a customer can forge a PASS | CONFIRMED (by construction) | CRITICAL |
| RT-033 | Under a Permahub-held key, the control plane notarises an unverified claim (no run observation) | CONFIRMED (design gap) | CRITICAL |
| RT-034 | No independent CI attestation; `external_run_url` is DB-only and absent from the schema | CONFIRMED | HIGH |
| RT-035 | No replay protection, no nonce, no current/historical claim scope | CONFIRMED | HIGH |
| RT-036 | Timestamps are self-asserted with no trusted time source and no labelling | CONFIRMED | HIGH |
| RT-037 | Key rotation/revocation/discovery specified nowhere (no schema, no table, P2 backlog) | CONFIRMED | HIGH |
| RT-038 | Receipt stored as `jsonb` → re-canonicalization can invalidate valid signatures | CONFIRMED (Postgres semantics) | HIGH |
| RT-039 | `issuer: "customer"` has no identity binding — cannot tell which customer | CONFIRMED | MEDIUM |
| RT-040 | Public receipts include `workspace_id`/`project_id` in the signed body | CONFIRMED | LOW |
| RT-041 | Test vector embeds a fake image digest (`sha256:cdcd…`), so "pinned image" determinism is not actually exercised | CONFIRMED | LOW |
| RT-042 | "PASS on malicious code" is a reputational risk absent from the threat model | CONFIRMED | MEDIUM |

**Resolution path:** choose one primary trust model (§3.2) and say so; add `trust_model`, `ci_binding`, `runner_evidence`, `nonce`, `verification_levels`, `snapshot_completeness` in a **receipt v2**; store canonical bytes; publish the key history and revocation schema before any public claim of third-party verifiability; rewrite the marketing to match the chosen model. **Do not** ship a public "signed receipt proves it" claim under Model A.
