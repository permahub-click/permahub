# Architecture Decision Records

Format: Context → Problem → Options → Decision → Rationale → Trade-offs → Consequences → Reversal conditions.

| ADR | Title | Status | Date |
|---|---|---|---|
| 0001 | Reposition to software continuity; retire permanent hosting as product scope | Accepted | 2026-12-02 |
| 0002 | Modular monolith with PostgreSQL, not microservices | Accepted | 2026-12-02 |
| 0003 | Execute verification in customer CI, not a hosted runner fleet | Accepted | 2026-12-02 |
| 0004 | Bring-your-own-bucket by default, managed storage as an option | Accepted | 2026-12-02 |
| 0005 | Object lists live in `bundle.json`; database stores only summary | Proposed | 2026-12-02 |
| 0006 | Freeze receipt v1: Ed25519 over JCS, offline verification | Accepted | 2026-12-02 |
| 0007 | No LLM in the critical path of snapshot, restore or verification | Accepted | 2026-12-02 |
| 0008 | Provider-neutral bundle; Arweave as optional anchor only | Accepted | 2026-12-02 |
| 0009 | Publish the receipt schema and an open verifier | Accepted | 2026-12-02 |
| 0010 | Receipt v2: declare the trust model; store canonical bytes | Proposed | 2026-12-03 |
| 0011 | Ship the open verifier under a permissive licence | Proposed | 2026-12-03 |
| 0012 | Defer blockchain anchoring | Proposed | 2026-12-03 |
| 0013 | Verification is dispatched and observed, not queued | Proposed | 2026-12-03 |
| 0014 | Snapshot content identity and completeness contract | Proposed | 2026-12-03 |

**Superseding an ADR:** add a new ADR with `Supersedes: NNNN`; never edit a decided ADR's decision.
