# Schema Registry

All machine-readable contracts in one place. **Rule:** every schema has an ID, a version, an owner and a compatibility policy. Code, docs and tests reference these IDs; no schema lives only in an implementation.

| Schema ID | File (proposed) | Version | Producer | Consumer | Compatibility |
|---|---|---|---|---|---|
| `permahub/manifest` | `schemas/manifest.v1.json` | 1.0.0 | CLI | CLI, control plane | Additive only within v1 |
| `permahub/bundle` | `schemas/bundle.v2.json` | 2.0.0 | CLI | verifier, export | **Frozen on publication**; changes → v3 |
| `permahub/bundle` (legacy) | `schemas/bundle.v1.json` | 1.0.0 | never emitted | verifier (read only) | Documented, not produced |
| `permahub/receipt` | `schemas/receipt.v2.json` | 2.0.0 | verifier | everyone, incl. third parties | Additive within v2 |
| `permahub/receipt` (legacy) | `schemas/receipt.v1.json` | 1.0.0 | frozen | verifier | **Frozen forever** |
| `permahub/error` | `schemas/error.v1.json` | 1.0.0 | CLI, API | CLI, agents | Additive enum values allowed |
| `permahub/api` | `schemas/api.v1.yaml` (OpenAPI) | 1.0.0 | control plane | SDK/CLI | Additive |
| `permahub/export` | `schemas/export.v1.json` | 1.0.0 | CLI | restore tooling | Additive |
| `permahub/ci-binding` | `schemas/ci-binding.v1.json` | 1.0.0 | control plane | CI templates | Additive |
| `permahub/key-history` | `schemas/key-history.v1.json` | 1.0.0 | control plane | verifier | Additive |
| `permahub/revocation` | `schemas/revocation.v1.json` | 1.0.0 | control plane | verifier | Additive |

**Canonicalization:** RFC 8785-style JSON Canonicalization Scheme (JCS): object keys sorted by UTF-16 code units; no insignificant whitespace; numbers in ECMAScript shortest round-trip form; `-0` normalized to `0`; non-finite numbers, unpaired surrogates and non-plain objects rejected. The canonicalizer is owned by `packages/verify` (Apache-2.0) and consumed by the rest of the repo: the app may import it, the verifier may not import the app (ADR-0011). There is exactly one implementation per language, validated against the vectors in §5.

---

## 1. Manifest schema (`permahub/manifest` v1)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://permahub.dev/schemas/manifest.v1.json",
  "title": "Permahub project manifest",
  "type": "object",
  "additionalProperties": false,
  "required": ["version", "project", "stack", "runtime", "build", "verification"],
  "properties": {
    "version": { "const": 1 },
    "project": { "type": "string", "pattern": "^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$" },
    "stack": { "enum": ["node", "bun", "python", "docker", "unknown"] },
    "runtime": {
      "type": "object",
      "additionalProperties": false,
      "required": ["name", "version"],
      "properties": {
        "name": { "type": "string", "maxLength": 32 },
        "version": { "type": "string", "maxLength": 32 },
        "image": { "type": "string", "maxLength": 256 }
      }
    },
    "package_manager": { "enum": ["npm", "pnpm", "yarn", "bun", "pip", "poetry", "uv", "none"] },
    "build": {
      "type": "object",
      "additionalProperties": false,
      "required": ["command"],
      "properties": {
        "command": { "type": "string", "minLength": 1, "maxLength": 512 },
        "workdir": { "type": "string", "maxLength": 256, "default": "." },
        "timeout_seconds": { "type": "integer", "minimum": 30, "maximum": 7200, "default": 1800 }
      }
    },
    "test": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "command": { "type": "string", "maxLength": 512 },
        "required": { "type": "boolean", "default": false }
      }
    },
    "smoke": {
      "type": "array",
      "maxItems": 10,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["id", "command"],
        "properties": {
          "id": { "type": "string", "pattern": "^[a-z0-9][a-z0-9-]{0,31}$" },
          "command": { "type": "string", "maxLength": 512 },
          "timeout_seconds": { "type": "integer", "minimum": 5, "maximum": 900, "default": 120 },
          "optional": { "type": "boolean", "default": false }
        }
      }
    },
    "allow_no_smoke": { "type": "boolean", "default": false },
    "env": {
      "type": "array",
      "maxItems": 100,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["name"],
        "properties": {
          "name": { "type": "string", "pattern": "^[A-Z_][A-Z0-9_]{0,127}$" },
          "required": { "type": "boolean", "default": true },
          "description": { "type": "string", "maxLength": 200 },
          "secret": { "type": "boolean", "default": false }
        }
      }
    },
    "services": {
      "type": "array",
      "maxItems": 5,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["name", "image"],
        "properties": {
          "name": { "enum": ["postgres", "mysql", "redis", "mongo", "custom"] },
          "image": { "type": "string", "maxLength": 256 },
          "version": { "type": "string", "maxLength": 32 }
        }
      }
    },
    "deploy": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "target": { "enum": ["vercel", "netlify", "fly", "render", "cloudflare", "docker", "other", "none"] },
        "config_files": { "type": "array", "maxItems": 20, "items": { "type": "string", "maxLength": 256 } }
      }
    },
    "storage": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "backend": { "enum": ["s3", "r2", "managed"] },
        "bucket": { "type": "string", "maxLength": 128 },
        "prefix": { "type": "string", "maxLength": 128 },
        "encryption": { "enum": ["none", "sse", "age"], "default": "sse" }
      }
    },
    "verification": {
      "type": "object",
      "additionalProperties": false,
      "required": ["cadence"],
      "properties": {
        "cadence": { "enum": ["manual", "daily", "weekly", "monthly", "on_release"] },
        "timeout_seconds": { "type": "integer", "minimum": 60, "maximum": 7200, "default": 1800 },
        "allow_lockfile_update": { "type": "boolean", "default": false }
      }
    },
    "exclude": { "type": "array", "maxItems": 100, "items": { "type": "string", "maxLength": 256 } },
    "detected": { "type": "boolean", "default": false }
  }
}
```

**Validation rules beyond JSON Schema** (must be enforced in code):
- At least one smoke check unless `allow_no_smoke: true`.
- `smoke` ids unique.
- `env` names unique.
- `storage.backend != managed` requires `bucket`.
- `version` must equal 1; unknown top-level keys are errors (forward compatibility via version bump).

---

## 2. Bundle schema (`permahub/bundle` v2)

**v2 changes (ADR-0014):** identity moves from `bundle_digest` over the whole document to `content_digest` over the content set only. `snapshot_id`, `created_at`, `captured_by`, `tool_versions` and `storage_binding_id` move into an undigested `capture` block. A required `completeness` block becomes part of the digest. `source` gains `tree`, `lfs[]` and `submodules[]`; `source.commit` accepts 40 or 64 hex. In git mode `objects[]` enumerates **stored objects** (bundle packfile, LFS objects, artifact blobs), not source files — the committed file list is derived from the git tree.

### v1 (legacy, not emitted)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://permahub.dev/schemas/bundle.v1.json",
  "title": "Permahub snapshot bundle manifest",
  "type": "object",
  "additionalProperties": false,
  "required": ["bundle_version", "snapshot_id", "created_at", "manifest", "source", "objects", "digest_algorithm"],
  "properties": {
    "bundle_version": { "const": 1 },
    "snapshot_id": { "type": "string", "pattern": "^[0-9A-HJKMNP-TV-Z]{26}$" },
    "created_at": { "type": "string", "format": "date-time" },
    "manifest": { "$ref": "https://permahub.dev/schemas/manifest.v1.json" },
    "manifest_sha256": { "type": "string", "pattern": "^[0-9a-f]{64}$" },
    "source": {
      "type": "object",
      "additionalProperties": false,
      "required": ["provider"],
      "properties": {
        "provider": { "enum": ["git", "tar"] },
        "commit": { "type": "string", "pattern": "^[0-9a-f]{40}$" },
        "branch": { "type": "string", "maxLength": 128 },
        "bundle_object": { "type": "string", "maxLength": 256 }
      }
    },
    "objects": {
      "type": "array",
      "minItems": 1,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["path", "sha256", "size"],
        "properties": {
          "path": { "type": "string", "maxLength": 512 },
          "sha256": { "type": "string", "pattern": "^[0-9a-f]{64}$" },
          "size": { "type": "integer", "minimum": 0 },
          "mode": { "type": "string", "pattern": "^[0-7]{3,4}$" }
        }
      }
    },
    "checksums": { "type": "object", "additionalProperties": { "type": "string", "pattern": "^[0-9a-f]{64}$" } },
    "tool_versions": { "type": "object", "additionalProperties": { "type": "string", "maxLength": 64 } },
    "digest_algorithm": { "const": "sha256" },
    "bundle_digest": { "type": "string", "pattern": "^sha256:[0-9a-f]{64}$" },
    "exclusions": { "type": "array", "maxItems": 1000, "items": { "type": "string", "maxLength": 512 } }
  }
}
```

**Digest definition (v2):** `content_digest = "sha256:" + hex(SHA-256(JCS(C)))` where `C` contains only `bundle_version`, `manifest_sha256`, `source` (`provider`, `commit`, `tree`, sorted `lfs[]`, sorted `submodules[]`), sorted `objects[]` and `completeness`. Capture metadata is excluded, so two captures of identical content with identical completeness produce the same digest. The complete normative definition is ADR-0014; this paragraph is a summary and the ADR wins. Receipts bind `content_digest`, never `snapshot_id`.

---

## 3. Receipt schema (`permahub/receipt` v2 current; v1 frozen)

**v2 changes (ADR-0010):** `snapshot_digest` → `content_digest`; `result` → `outcome` (`verified`/`partial`/`failed`); required `trust_model`, `issuer_identity`, `executor`, `verification_levels`, `snapshot_completeness` and `nonce`; `ci_binding` required for every `executor: ci` record; `limitations` becomes a closed enum; `claims` is removed (the verifier reports record age instead). The JSON below is the frozen **v1** document, kept because v1 receipts must remain verifiable forever.

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://permahub.dev/schemas/receipt.v1.json",
  "title": "Permahub restore receipt",
  "type": "object",
  "additionalProperties": false,
  "required": ["receipt_version", "issuer", "issuer_key_id", "receipt_id", "workspace_id", "project_id", "snapshot_digest", "result", "started_at", "finished_at", "duration_ms", "environment", "checks", "limitations", "signature"],
  "properties": {
    "receipt_version": { "const": "1" },
    "issuer": { "enum": ["permahub", "customer"] },
    "issuer_key_id": { "type": "string", "maxLength": 64 },
    "receipt_id": { "type": "string", "pattern": "^[0-9A-HJKMNP-TV-Z]{26}$" },
    "workspace_id": { "type": "string", "maxLength": 64 },
    "project_id": { "type": "string", "maxLength": 64 },
    "snapshot_digest": { "type": "string", "pattern": "^sha256:[0-9a-f]{64}$" },
    "source_revision": {
      "type": "object",
      "additionalProperties": false,
      "properties": {
        "provider": { "enum": ["git", "tar"] },
        "commit": { "type": "string", "pattern": "^[0-9a-f]{40}$" }
      }
    },
    "result": { "enum": ["pass", "fail"] },
    "started_at": { "type": "string", "format": "date-time" },
    "finished_at": { "type": "string", "format": "date-time" },
    "duration_ms": { "type": "integer", "minimum": 0 },
    "environment": {
      "type": "object",
      "additionalProperties": false,
      "required": ["image", "os", "arch", "runtime", "package_manager"],
      "properties": {
        "image": { "type": "string", "maxLength": 512 },
        "os": { "type": "string", "maxLength": 32 },
        "arch": { "type": "string", "maxLength": 16 },
        "runtime": { "type": "string", "maxLength": 64 },
        "package_manager": { "type": "string", "maxLength": 64 }
      }
    },
    "checks": {
      "type": "array",
      "minItems": 1,
      "items": {
        "type": "object",
        "additionalProperties": false,
        "required": ["id", "kind", "result", "duration_ms"],
        "properties": {
          "id": { "type": "string", "maxLength": 64 },
          "kind": { "enum": ["integrity", "dependency", "build", "smoke", "custom"] },
          "result": { "enum": ["pass", "fail", "skipped"] },
          "duration_ms": { "type": "integer", "minimum": 0 },
          "command": { "type": "string", "maxLength": 512 }
        }
      }
    },
    "failure": {
      "type": "object",
      "additionalProperties": false,
      "required": ["category", "message"],
      "properties": {
        "category": { "enum": ["integrity", "dependency", "build", "runtime", "smoke", "timeout", "environment", "config"] },
        "message": { "type": "string", "maxLength": 2000 },
        "log_ref": { "type": "string", "maxLength": 256 }
      }
    },
    "limitations": { "type": "array", "minItems": 1, "items": { "type": "string", "maxLength": 200 } },
    "signature": { "type": "string", "pattern": "^[0-9a-f]{128}$" }
  }
}
```

**Signature definition (v2):** `signature = hex(Ed25519.sign(body_canonical))`, where `body_canonical` is the exact JCS bytes persisted by the producer. Producers MUST emit JCS-normalised numbers and MUST NOT rely on a consumer's JSON parser preserving their form. A verifier MUST re-canonicalize the parsed body and reject the record if the result differs from the recorded `body_sha256` — this is what makes the stored-bytes rule enforceable across implementations. `limitations` is a closed enum, shared verbatim with ADR-0010: `no_data_state`, `no_infrastructure_state`, `no_external_services`, `no_secrets_state`, `network_dependent_install`, `working_tree_excluded`, `lfs_not_captured`, `submodules_not_captured`, `smoke_checks_user_defined`, `trivial_smoke`, `partial_completeness`, `environment_customer_controlled`, `timestamp_self_asserted`, `signature_not_independent`.

**Invariants (validated by the verifier):**
- `outcome == "verified"` ⇒ integrity, dependency and build checks pass, at least one non-trivial `smoke` check passed, `snapshot_completeness.status == "complete"`, no `failure`, and `limitations` contains no downgrading entry (`trivial_smoke`, `partial_completeness`, `network_dependent_install` against a `hermetic: true` manifest).
- `outcome == "partial"` ⇒ integrity and build pass and at least one of the downgrade conditions above holds.
- `outcome == "failed"` ⇒ `failure` present with exactly one category.
- `trust_model == "keyless"` ⇒ `issuer_identity` and `ci_binding` present; `trust_model == "self"` ⇒ `ci_binding` may be absent when `executor == "local"`.
- `limitations` must be consistent with `trust_model`: a `keyless` record may not carry `signature_not_independent`, and a `self` record may not omit it.
- `duration_ms ≈ finished_at - started_at` (tolerance 5 s), both self-asserted.
- `receipt_version == "2"`, `additionalProperties: false` everywhere.

---

## 4. Error schema (`permahub/error` v1)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://permahub.dev/schemas/error.v1.json",
  "title": "Permahub error",
  "type": "object",
  "additionalProperties": false,
  "required": ["error"],
  "properties": {
    "error": {
      "type": "object",
      "additionalProperties": false,
      "required": ["code", "message"],
      "properties": {
        "code": { "enum": ["E_AUTH", "E_SCHEMA", "E_SECRET", "E_INTEGRITY", "E_STORAGE", "E_DEP", "E_BUILD", "E_SMOKE", "E_TIMEOUT", "E_QUOTA", "E_NETWORK", "E_UNSUPPORTED", "E_CONFLICT", "E_NOT_FOUND"] },
        "message": { "type": "string", "maxLength": 2000 },
        "details": { "type": "object" },
        "request_id": { "type": "string", "maxLength": 64 },
        "retryable": { "type": "boolean", "default": false }
      }
    }
  }
}
```

**Rule:** error messages must never echo secrets, file contents or env values. `details` may include field paths, object keys and digests, not payloads.

---

## 5. Deterministic test vector (receipt v1)

Generated by executing the actual `canonicalize()` and Ed25519 implementation in this repository with a fixed seed. This vector must be reproduced by every implementation (TypeScript, Rust, any third-party verifier).

```
seed (hex, 32 bytes): 1111111111111111111111111111111111111111111111111111111111111111
public key (hex):     d04ab232742bb4ab3a1368bd4615e4e6d0224ab71a016baf8520a332c9778737
body SHA-256:         ff9bb8f2f007e95dba598b992d5453cffff6e7540a08916055c0bed1599232d8
signature (hex):      a59ebf30484a5bc028d976fedb110be5af415c92ef6b8470f6c6623d42745369
                      4ec88546c2e9780a37d847f8f2fc084329f0bd88228ae2ff896536ffb0ed6a08
```

Canonical body (exact bytes to sign, UTF-8):

```json
{"checks":[{"duration_ms":1200,"id":"integrity","kind":"integrity","result":"pass"},{"command":"bun run build","duration_ms":180000,"id":"build","kind":"build","result":"pass"},{"command":"node dist/healthcheck.js","duration_ms":30000,"id":"smoke","kind":"smoke","result":"pass"}],"duration_ms":252000,"environment":{"arch":"x64","image":"node:22-bookworm@sha256:cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd","os":"linux","package_manager":"bun 1.4.5","runtime":"node 22.12.0"},"finished_at":"2026-12-02T10:04:12Z","issuer":"permahub","issuer_key_id":"test-key-1","limitations":["database state not captured","smoke checks defined by project"],"project_id":"prj_test","receipt_id":"01JQZ0TESTVECTOR0000000000","receipt_version":"1","result":"pass","snapshot_digest":"sha256:abababababababababababababababababababababababababababababababab","source_revision":{"commit":"0123456789abcdef0123456789abcdef01234567","provider":"git"},"started_at":"2026-12-02T10:00:00Z","workspace_id":"ws_test"}
```

**Verification procedure:** parse JSON → JCS → SHA-256 must equal `body SHA-256` → Ed25519 verify with `public key` must succeed → mutate any byte and verification must fail. This is the acceptance test for PRD-AC-007.

**The v2 vector does not exist yet and must not be invented.** Before `receipt.v2` is published, a second vector MUST be generated by the reference implementation and must cover, at minimum: a `partial` outcome; `trust_model: self` with `executor: local` and no `ci_binding`; a `jsonb` round-trip hazard (for example `1200.0`, `1e3`, a 64-bit integer at the safe-integer boundary); an empty `checks` array with the corresponding `limitations`; and a rejected-signature mutation. Until that vector exists and passes in both TypeScript and Rust, the v2 schema is `Draft`, not `Frozen`.

---

## 6. Cross-language alignment rules

1. **One schema source of truth.** Generate TypeScript and Rust types from the JSON Schemas; never hand-maintain parallel types.
2. **One canonicalizer per language, same test vectors.** Rust must pass the vector above before the Git helper is considered compatible.
3. **Enum values are wire values.** Do not rename enums without a version bump; map to user-facing labels in the UI layer.
4. **No implicit nulls.** Optional fields are omitted, never `null`, except where the schema explicitly allows null.
5. **Timestamps** are RFC 3339 UTC with `Z`; no local offsets.
6. **Digests** always carry the `sha256:` prefix in external documents; internal bytea stores raw bytes.
7. **Schema changes** require: version bump for breaking changes, registry update, test vector update, migration note in `docs/engineering/DATA-MODEL.md`.
8. **Ownership and licence.** `packages/verify` owns the canonicalizer and the published schema files and ships them under Apache-2.0; the rest of the repository remains AGPL-3.0-only. The dependency is one-way: app → verify, never verify → app (ADR-0011).
9. **Never re-canonicalize from a database representation.** Verification always runs over the stored canonical bytes; `jsonb`/`dict` round-trips are permitted for indexing only (ADR-0010 R4).
10. **A schema is not `Frozen` until a v2 test vector passes.** Editorial `Frozen` status has no meaning without a vector; see §5.

---

## 7. Compatibility policy

| Change | Allowed in v1? | Action |
|---|---|---|
| Add optional field | Yes | Minor schema version; consumers ignore unknown optional fields |
| Add enum value to `failure.category` | Yes | Consumers must handle unknown by displaying raw value |
| Rename field | No | v2 |
| Change digest algorithm | No | v2 |
| Change canonicalization | No | v2 (breaks all signatures) |
| Remove field | No | v2 |
| Tighten validation | Yes, only if existing valid documents remain valid | Document |

**Deprecation:** v1 receipts must remain verifiable forever. The verifier ships with all historical schema versions it supports; it never silently rejects an old receipt as "invalid" when it is merely "older".
