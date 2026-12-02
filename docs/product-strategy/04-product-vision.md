# 04 — Product Vision

## 1. Vision statement

> **Every software project should be recoverable by someone who did not build it — and that recovery should be provable.**

## 2. The world we are betting on

Software production is shifting from humans typing to humans directing agents. In that world:

- Code volume per project rises faster than review capacity.
- The people who understand a system change more often (contractors, agents, distributed teams).
- The configuration that makes software run — environment variables, service topology, build flags, migrations — is spread across dashboards and memory.
- Providers change terms, expire artifacts and occasionally break access.

The result: **more software, more state, fewer people who can reconstruct it.** Continuity becomes a first-class engineering concern, like testing or version control before it. The company that makes recovery *routine and evidenced* owns a durable position in the software lifecycle.

**HYPOTHESIS** — In five years, "has a current restore receipt" will be as normal a repository badge as "build passing". If that is true, the category is real and Permahub should be early. If it is false, Permahub is a niche tool for careful teams — still a business, but a smaller one.

---

## 3. Three horizons

### Horizon 1 (0–12 months): Prove recovery for small teams
- CLI-first: `snapshot`, `verify`, `restore`, `export`.
- Two stacks (Node/Bun + Postgres; Python + Postgres), Docker optional.
- Verification runs in the customer's CI; no hosted runner fleet.
- Signed receipts; 3-month history on paid plans.
- Design partners: 4 teams + 3 agencies.
- Success: 100 projects with ≥1 passing receipt; 20 paying accounts.

### Horizon 2 (12–30 months): Become the continuity layer for teams and agents
- Scheduled verification, drift detection, alerts, team roles.
- MCP server + GitHub Action + GitLab CI component.
- Handover packages and agency white-label.
- Receipt schema published; integrations with artifact registries (link bundle to artifact).
- Success: 500+ paying accounts; ≥40% of verifications triggered by CI/agents; net revenue retention >110%.

### Horizon 3 (30–60 months): Be the evidence standard for software continuity
- Enterprise controls: SSO/SCIM, audit log export, retention policies, data residency.
- Verification of multi-service systems and infrastructure state (Terraform/K8s manifests, not live infra).
- Third-party attestation partnerships; auditor-facing reports.
- Optional: acquisition of/merger with a backup vendor for infrastructure-level coverage.
- Success: enterprise contracts; receipts referenced in procurement; category recognized.

---

## 4. Product principles

1. **Proof over promises.** Never claim a project is recoverable without an executed check.
2. **The bundle outlives the company.** Export must work without Permahub.
3. **Deterministic core, probabilistic assist.** LLMs suggest; validators decide.
4. **No secrets by default.** Capture names and schema, never values, unless explicitly encrypted and opted in.
5. **Restore is non-destructive.** New directory by default; overwrite requires explicit force.
6. **Failure is a first-class output.** A failed verification with a clear reason is more valuable than a vague pass.
7. **Run where the customer already runs.** CI first; hosted runners are a later, optional convenience.
8. **One command to value.** Setup friction is the primary adoption killer.
9. **Integrate, don't replace.** Git hosts, registries, clouds and agents are partners.
10. **Say what was verified.** Receipts enumerate checks, versions and limitations.

---

## 5. Scope: what we build and refuse to build

| Build | Refuse (for now) |
|---|---|
| Snapshot/verify/restore CLI | Git hosting, code review, CI compute |
| Project manifest + stack detection | General-purpose artifact registry |
| Restore receipts + open verifier | Permanent public web hosting |
| CI integrations (GitHub, GitLab) | Custom TLD/DNS product |
| MCP server + scoped agent tokens | Decentralized compute marketplace |
| Handover export | Payment gateway / crypto payments |
| Team roles + audit log (H2) | Kubernetes live-cluster DR (H3 at most) |
| BYO bucket + managed storage option | Multi-cloud runtime abstraction |

**Rationale for refusals:** each consumes engineering and support without strengthening the recovery job, and several invite competition with free, entrenched platforms.

---

## 6. What success looks like to each stakeholder

| Stakeholder | Success |
|---|---|
| Customer | "We know our recovery works, and we can prove it in a meeting." |
| Agency | "Handover is a deliverable we charge for, not a scramble." |
| Agent | "I can checkpoint and verify without a human writing a runbook." |
| Investor | "A recurring evidence product with expanding ACV and structural neutrality." |
| Employee | "We are building the thing that stops 2 a.m. disasters, honestly." |

---

## 7. The five-year picture

A developer pushes code; an agent opens a checkpoint; CI runs the restore drill; a receipt lands in the repo and in the client's handover folder. When a provider changes terms, the team restores from their own bucket in an hour. When an auditor asks "can you rebuild release 4.2?", someone pastes a receipt link instead of scheduling a meeting. Permahub is not visible in that story — it is the plumbing that makes it true, and that is the point.

---

## 8. Vision risks

| Risk | What it would mean |
|---|---|
| "Continuity" never becomes a budget line | Company remains a small tool; consider enterprise-only or acquisition |
| Platforms make verification free | Shift to agency handover/white-label and cross-provider evidence |
| Agents make environments self-healing | Narrow to evidence/audit and handover |
| Verification cannot generalize | Serve a niche stack community; lower ambition, higher margin |
