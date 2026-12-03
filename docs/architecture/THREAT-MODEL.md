# Threat Model

**Method:** STRIDE per trust boundary + abuse-case analysis + crypto contract review. Each threat has an ID, likelihood (L/M/H), impact (L/M/H), and a specific mitigation that must be testable.

**Assets:** source code and bundles, env var names/values, signing keys, tokens, receipts (integrity/authenticity), customer repo identifiers, audit logs, availability of restore.

**Adversaries:** curious tenant, malicious tenant, compromised CI, malicious dependency, insider/operator, stolen laptop, supply-chain attacker, abusive free-tier user, agent misconfiguration.

---

## 1. Trust boundaries and entry points

| Boundary | Entry points | Notes |
|---|---|---|
| Customer machine | CLI, local keys, Docker socket | Highest trust; a customer-held key never leaves. A notary key is KMS-held by Permahub and never reaches the customer |
| Customer CI | Action, tokens, logs | Compromisable; tokens must be short-lived and scoped |
| Customer bucket | S3 API, credentials | Untrusted storage; integrity checked on read |
| Control plane | HTTPS API, webhooks, MCP | Multi-tenant; RLS + scoping |
| Web console | Browser, session cookies | XSS/CSRF surface |
| Agent runtime | MCP tools, scoped tokens | Untrusted reasoning; deterministic validation |
| Third-party verifier | Public receipt, public key | No secrets; must not need network |

---

## 2. STRIDE analysis

### 2.1 Spoofing

| ID | Threat | L | I | Mitigation |
|---|---|---|---|---|
| S1 | Attacker uses a stolen CI token to snapshot a malicious repo | M | M | Short expiry (≤24 h), project scoping, IP allowlist optional, anomaly alerts |
| S2 | Forged receipt presented as genuine | M | H | Ed25519 signature; key ID and fingerprint in the receipt; offline verify against published key history; revocation checked |
| S5 | A `self`- or `notary`-signed receipt is presented as independently verified execution | **H** | **H** | `trust_model` is mandatory and machine-readable; only `keyless` may be described as independent evidence; the verifier renders the model and refuses to output a bare "valid" |
| S3 | Malicious MCP client impersonates an agent | M | M | Agent tokens distinct from CI; read-only default; no destructive tools |
| S4 | Session hijack on web console | L | H | HttpOnly/Secure/SameSite cookies, MFA for owners, short sessions |

### 2.2 Tampering

| ID | Threat | L | I | Mitigation |
|---|---|---|---|---|
| T1 | Bundle object replaced in customer bucket | M | H | SHA-256 per stored object plus `content_digest` verified before restore; fail closed |
| T2 | `bundle.json` edited to point at other objects, or to hide an exclusion | M | H | `content_digest` covers the stored-object set **and** the completeness block; a verifier recomputes it |
| T3 | Receipt body altered | M | H | Signature over `body_canonical`; verifier re-canonicalizes and rejects unless it equals `body_sha256` |
| T4 | DB metadata altered to mark a failing project verified | L | H | Status derived from **observed** receipts only; `observed` cannot be set without a verified signature; audit |
| T7 | An old valid receipt is replayed as current state | M | M | `nonce` for presentation freshness; the verifier reports record age from self-asserted timestamps and never asserts present state |
| T5 | Manifest modified between snapshot and verify | M | M | Digest binds manifest; verification uses bundled manifest, not local file |
| T6 | Malicious dependency executes during build | H | H | Sandboxed non-root container; network egress logged; no host mounts; lockfile enforcement |

### 2.3 Repudiation

| ID | Threat | L | I | Mitigation |
|---|---|---|---|---|
| R1 | Customer denies triggering a restore/export | L | M | Signed audit events with actor + token ID; append-only |
| R2 | Operator denies accessing metadata | L | M | Break-glass access audited and alerted; no content access by design |

### 2.4 Information disclosure

| ID | Threat | L | I | Mitigation |
|---|---|---|---|---|
| I1 | Secret captured in snapshot | M | **H** | Pre-upload scanner; env values never captured; `.env` excluded by default; tests |
| I2 | Cross-tenant metadata leak | L | H | RLS + workspace_id in every query; 404 on foreign IDs; automated cross-tenant test |
| I3 | Bundle readable via misconfigured bucket | M | H | Setup validator checks public-access-block; docs; warning if ACL public |
| I4 | Logs contain source or env values | M | H | Redaction allowlist; log tail capped and scanned; no raw stdout persisted |
| I5 | Repo identifier leak via DB dump | L | M | HMAC of repo ref; no plaintext URLs |
| I6 | Receipt leaks sensitive project info | M | M | Receipts contain digests, not code; workspace/project IDs are opaque. Note that `snapshot_completeness` does reveal state classes (for example, whether a working tree existed) |

### 2.5 Denial of service

| ID | Threat | L | I | Mitigation |
|---|---|---|---|---|
| D1 | Free-tier abuse (mass snapshots) | H | M | Quotas, rate limits, storage caps, email verification |
| D2 | Expensive verification flood | M | M | Per-workspace concurrency limits; verification credits; CI-executed by default |
| D3 | Object enumeration | M | L | No public listing; unguessable IDs + auth |
| D4 | Scheduler thundering herd | M | M | Jitter, per-workspace caps, leader election |

### 2.6 Elevation of privilege

| ID | Threat | L | I | Mitigation |
|---|---|---|---|---|
| E1 | Viewer escalates to member | L | H | Server-side role checks; no role in client token claims |
| E2 | Agent token triggers destructive action | M | H | Destructive operations not exposed via MCP; restore requires human token |
| E3 | Path traversal in bundle extraction | M | H | Reject `..`, absolute paths, symlinks; extract to staging; canonical path check |
| E4 | Command injection via manifest commands | M | H | Commands are executed intentionally by the customer, but in a sandbox with no host secrets; warn on shell metacharacters |
| E5 | SSRF via storage endpoint | M | M | Endpoint allowlist/validation; block link-local/metadata IPs |
| E6 | Operator bypasses RLS | L | H | Separate migration role; no superuser in app; audit break-glass |

---

## 3. Abuse cases

| Case | Description | Control |
|---|---|---|
| A1 | Free-tier crypto miner | Verification runs in *customer* CI, so abuse costs the attacker; Permahub-hosted runners (if any) require payment |
| A2 | Public file host | Managed storage is private by default; no public URL for bundles |
| A3 | Credential harvesting via fake "storage setup" | Only official endpoints; never ask for long-lived cloud keys in the web UI; prefer OIDC/role assumption |
| A4 | Fake receipts for a client | Public key + issuer identity; clients should verify with the open verifier; receipts include issuer key ID |
| A5 | Impersonation of Permahub support | Support never asks for private keys or env values; documented policy |

---

## 4. Crypto contract (normative)

| Purpose | Algorithm | Parameters | Encoding |
|---|---|---|---|
| Receipt signature | Ed25519 (RFC 8032) | 32-byte public key, 64-byte signature | hex, lowercase |
| Canonicalization | JCS (RFC 8785) | UTF-8, sorted keys, ECMAScript numbers | UTF-8 bytes |
| Content digest | SHA-256 over JCS of the content set | 32 bytes | `sha256:<hex>` external, raw bytea internal |
| Receipt canonical bytes | JCS (RFC 8785) | exact stored bytes | `body_canonical` bytea; parsed JSON is an index only |
| Managed storage encryption | AES-256-GCM | 96-bit random nonce, 128-bit tag, AAD `permahub:v1:<workspace_id>:<object_key>` | binary |
| Key wrapping | AES-256-GCM | KEK in KMS; per-object DEK | binary |
| KDF (if passphrase) | Argon2id | m=64 MiB, t=3, p=1, 16-byte salt | base64url |
| Client-side encryption (V1.5) | age v1 | X25519 + ChaCha20-Poly1305 STREAM | age format |
| Token | 256-bit CSPRNG | stored as SHA-256 | base64url to user, hash in DB |

**Rules:** no custom crypto; no key reuse across purposes; no nonce reuse (random 96-bit with per-key volume limits, rotate at 2^32 messages); keys rotatable without re-signing old receipts (key ID + published key history).

---

## 5. Agent-specific threats

| ID | Threat | Mitigation |
|---|---|---|
| AG1 | Prompt injection in repo content tells the agent to exfiltrate secrets | Agent has no secret access; tools are narrow; outputs are metadata only; content is treated as data |
| AG2 | Agent creates snapshots of the wrong project | Project allowlist + explicit workspace binding in token |
| AG3 | Agent loops, causing cost/quota exhaustion | Server-side quotas; idempotency keys; max runs/hour |
| AG4 | Agent misreports a failed verification as success | The outcome is derived by rule from an executed record, never from model output; the receipt is signed by the executor against a declared key |
| AG5 | Agent-supplied manifest command is malicious | Commands execute only in sandbox; warning; no host mounts; reviewed defaults |

**Hard rule:** an LLM may *propose* a manifest or a fix; only deterministic validation and a real rebuild can produce `outcome: verified`.

---

## 6. Residual risks (accepted, with rationale)

1. **Customer bucket misconfiguration** cannot be fully prevented; we validate and warn, but the customer owns the bucket.
2. **CI provider compromise** can forge a run in that CI; receipts record the environment and CI binding, and customers who need more can require `keyless` attestation. A `self` receipt is forgeable by its own signer **by design** — that is what the trust model discloses, not a defect to patch.
3. **Metadata confidentiality** is limited: Permahub knows project names and stack shapes; this is disclosed in the DPA.
4. **Availability during control-plane outage**: verification and restore continue locally; only new scheduling/receipt indexing is affected.

---

## 7. Security verification plan (must pass before GA)

- Cross-tenant access tests (automated, every PR).
- Path traversal and archive bomb tests (zip/tar bombs, symlinks, hardlinks).
- Secret scanner corpus with false-positive/negative review.
- Receipt test vectors for v1 and v2 (both outcomes, all three trust models, a `jsonb` numeric round-trip) plus mutation tests on every field.
- Dependency and container image scanning in CI.
- External penetration test before public GA.
- Tabletop exercise: key compromise, bucket leak, malicious bundle.
