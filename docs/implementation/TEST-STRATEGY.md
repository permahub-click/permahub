# Test Strategy

**Principle:** tests exist to protect trust surfaces (integrity, pass/fail, signatures, tenant isolation) and to keep the vertical slice shippable. Coverage percentage is not a goal; behavioural coverage of failure modes is.

---

## 1. Test pyramid and scope

| Layer | What | Tooling | Speed | Runs |
|---|---|---|---|---|
| Unit | Pure functions: canonicalize, digest, judge, validators, diff | `bun test` | ms | Every save/PR |
| Contract | JSON Schemas, CLI JSON, API OpenAPI, receipt vectors | `ajv`, schema tests | ms | Every PR |
| Integration | Storage adapters, DB/RLS, auth, scheduler | testcontainers/local Postgres + MinIO | seconds | Every PR |
| End-to-end | init → snapshot → verify → receipt → restore/export | Docker + GitHub Actions (nightly) | minutes | PR (smoke) + nightly (full) |
| Security | Cross-tenant, path traversal, secret corpus, injection, authz | custom suites + scanner | seconds–minutes | Every PR + quarterly pen test |
| Chaos | Corrupt object, kill control plane, key rotation, CI outage | fault injection scripts | minutes | Weekly/monthly |
| Compatibility | macOS/Ubuntu/WSL2, Node/Python versions, Docker/Podman | CI matrix | minutes | Nightly |
| Performance | Snapshot/verify budgets | benchmark harness | minutes | Weekly |
| Accessibility | WCAG 2.1 AA on web | axe + manual | minutes | PR for UI + pre-GA audit |

---

## 2. Trust-surface test requirements (non-negotiable)

| Surface | Required tests |
|---|---|
| Canonicalization | JCS vectors; unpaired surrogate rejection; `-0`; non-finite; key order; nested objects |
| Receipt signing | Published vector reproduced byte-for-byte; every field mutation rejected; signature length/encoding |
| Verification judge | PASS only when integrity+deps+build+all required checks pass; skipped required check ⇒ no PASS; timeout ⇒ FAIL |
| Integrity | Corrupt object, reordered chunks, wrong size, truncated bundle, missing object, hash collision simulation (mocked) |
| Tenant isolation | Foreign project ID → 404; RLS bypass attempt; token from workspace A on B |
| Secrets | Seeded corpus recall ≥95%; no value ever written to logs/DB/receipt; `.env*` excluded |
| Authz | Viewer cannot snapshot; agent cannot restore/export/delete; CI token scoped to one project |
| Deletion | Metadata gone ≤24 h; managed objects gone ≤30 days; customer bucket untouched |

---

## 3. Test data and fixtures

- **Sample apps** (versioned repos): `node-postgres`, `python-postgres`, `node-redis`, `monorepo`, `native-dep`, `no-lockfile`, `private-submodule`.
- **Adversarial fixtures:** zip bomb, tar with `../`, symlink escape, 10 GB sparse file, filename with newline, prompt-injection README, fake receipt with mutated body.
- **Secret corpus:** 100 seeded secrets across 8 providers + 100 benign high-entropy files.
- **Golden files:** manifests, bundle.json, receipts, CLI JSON, error objects.
- **No production data** in tests, ever. No customer repos without written permission.

---

## 4. Determinism and flakiness

| Rule | Detail |
|---|---|
| Pinned images | Digest-pinned verification images, never tags |
| Pinned toolchain | Lockfiles enforced; `allow_lockfile_update: false` by default |
| Time | Injected clock; no `Date.now()` in domain logic |
| Network | Integration tests use local registries/mirrors; e2e records network calls |
| Flaky policy | A test flaky twice is quarantined with an owner and a date; it cannot be silently retried in CI |
| Repeat runs | Verification determinism test runs each fixture 10× nightly |

---

## 5. CI pipeline

```text
lint → typecheck → unit → contract → integration (Postgres/MinIO) → e2e smoke
     → security suite → build → publish artifacts (signed)
nightly: full e2e matrix, compatibility matrix, chaos subset, performance
weekly: chaos full, restore drill of a real export, dependency/vuln scan
pre-release: pen test (external), accessibility audit, receipt vector cross-language
```

**Gates:** no merge on failing trust-surface tests; no release on open critical vulnerabilities; no GA without pen test and cross-language vector parity.

---

## 6. Environment matrix

| Environment | Versions |
|---|---|
| OS | Ubuntu 22.04/24.04, macOS 13+, Windows WSL2 |
| Runtimes | Node 20/22, Bun 1.2+, Python 3.11/3.12 |
| Containers | Docker 24+, Podman 4+ |
| Storage | R2, S3, MinIO (local) |
| CI | GitHub Actions (primary), GitLab CI (beta) |

---

## 7. Performance tests

| Test | Budget | Failure action |
|---|---|---|
| Snapshot 500 MB / 20k files | ≤60 s p50, ≤180 s p95 | Profile, chunking/compression tuning |
| Verify sample app | ≤8 min p50, ≤30 min cap | Cache layers, image size |
| Restore 500 MB | ≤3 min p50 | Parallel fetch, streaming |
| API p95 | ≤200 ms (reads), ≤500 ms (writes) | Index/query review |
| Receipt verify (offline) | ≤50 ms | Avoid unnecessary parsing |

---

## 8. Security testing plan

1. **SAST** on every PR; **dependency scanning** daily; **container scanning** on image build.
2. **Secret scanning** of the repo and of test fixtures (meta: ensure fixtures are fake).
3. **Authorization matrix tests** generated from the capability table in `docs/ai/AGENT-INTERACTION-MODEL.md`.
4. **Fuzzing** of archive extraction, DNS-like parsers (if retained), and JSON receipt parsing.
5. **Prompt-injection suite** for AI features (30 fixtures).
6. **External pen test** before GA; remediation SLA: critical 7 days, high 30.
7. **Threat-model review** each major feature; update `THREAT-MODEL.md`.

---

## 9. Manual and exploratory testing

| Area | When | What |
|---|---|---|
| First-run experience | Each alpha release | 3 unmoderated sessions, time-to-receipt |
| Failure comprehension | Each failure-message change | 5-second test: can a dev state the cause and next action? |
| Incident drill | Monthly | Restore a real project under time pressure |
| Accessibility | Pre-GA | Keyboard-only, screen reader, 200% zoom |

---

## 10. Test metrics that matter

| Metric | Target |
|---|---|
| Trust-surface mutation tests passing | 100% |
| Cross-tenant tests passing | 100% |
| Secret corpus recall | ≥95% |
| E2E pass rate (non-flaky) | ≥99% on main |
| Mean time to detect broken main | <15 min |
| Escaped defects in trust surfaces | 0 |

**Not tracked as goals:** line coverage, test count, assertion count.

---

## 11. Known gaps before implementation

1. No automated tests exist for the new product (documented design only).
2. The existing repo's Worker integration tests cannot run offline (remote KV binding), and 2 CLI tests fail under Bun's `homedir()` behaviour — both must be fixed before the repo can serve as a CI baseline.
3. Cross-language receipt verification (Rust) is specified but not implemented.
