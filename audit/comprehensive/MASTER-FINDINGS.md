# MASTER-FINDINGS — Consolidated findings register

| ID | Severity | Domain | Title | Evidence | Status |
|---|---|---|---|---|---|
| PH-FUNC-001 | High | Functionality | Provider-backed lifecycle chỉ metadata/contracts | runtime.ts:23-31; builds/API.md:22-30 | Confirmed incomplete |
| PH-FUNC-002 | High | Functionality | Renewal server record(body,[]) reject mọi request | providers/renewal-server.ts:56; validation.ts:11-16 | Confirmed |
| PH-FUNC-003 | High | Functionality/Data | Bare digest không khớp sha256: provider | products/contracts.ts:17; renewal-port.ts:48-65; providers/validation.ts:29-32 | Confirmed |
| PH-DATA-001 | High | Data/Reliability | Failed/prepared renewal bị loại vĩnh viễn | reconciliation.ts:426-430,488-494,706-718 | Confirmed |
| PH-DATA-002 | High | Recovery/Security | Multi-owner recovery changes()=1 rollback | recovery.ts:355-362; commandResult guard | Confirmed |
| PH-DATA-003 | Medium | Data/Quota | Renewal history tích lũy quota dù retention=3 | migration 0016:5-45; migration 0002:107-108; quota.ts:132 | Confirmed lifecycle behavior |
| PH-GIT-001 | High | Security/Functionality | Upload trước authorization/register | git-helper/main.rs:827-839 | Confirmed code; live effect unverified |
| PH-GIT-002 | High | Security/Data | Native/v1 register bypass attribution/quota | coordinators.ts:118-124,155-164; migration 0016:5-45 | Confirmed |
| PH-GIT-003 | High | Security/ACL | Legacy v1 refs vẫn ghi sau transfer/remove | index.ts:242-254; identity.ts:257-261; coordinators.ts:395 | Confirmed by code |
| PH-GIT-004 | Medium | Functionality/Performance | 80 MiB sibling blobs làm clone 429 | legacy-read.ts:31-52 | Confirmed by static/in-memory scenario |
| PH-GIT-005 | Medium | Reliability/Quota | 1,600 object push vượt daily write quota | main.rs:827-839 batches 16; commands daily guard | Confirmed by static scenario |
| PH-GIT-006 | Medium | Functionality | Push local HEAD đổi remote symbolic HEAD | main.rs:844-851; RepoCoordinator | Confirmed |
| PH-GIT-007 | Medium | Functionality | API repo names helper không clone được | products/contracts.ts:52-57; handles.ts:195-204 | Confirmed |
| PH-APP-001 | Medium/Conditional | Security/Functionality | AppForge backup thiếu current resource ACL | forge-backup.ts:64,77; builds/delivery.ts:33-37 | Confirmed conditional on backup port |
| PH-APP-002 | Medium | Reliability/API | Async backup replay trả result accepted cũ | commands.ts:252-266; in-memory actual test | Confirmed |
| PH-UX-001 | High/P1 | UX/Accessibility | Mobile mất Account/Workspace | AppShell.astro:27; global.css:401-405; evidence:881-916 | Confirmed observed |
| PH-UX-002 | Medium/P2 | UX/Functionality | Một query 503 làm index thành 0 resources | dashboard.ts:366-397; evidence:841-858 | Confirmed fixture |
| PH-UX-003 | Medium/P2 | UX/Security copy | Browser key persisted nhưng copy memory-only | account-auth.ts:37-59; supplemental:26-44 | Confirmed observed |
| PH-UX-004 | Medium/P2 | UX/Accessibility | Publish review bỏ qua checkbox focus | dashboard.ts:849-865; evidence:919-947 | Confirmed observed |
| PH-UX-005 | Medium/P2 | UX/Accessibility | Remove reference mất focus/sai numbering | references.ts:54-62; evidence:956-970 | Confirmed observed |
| PH-UX-006 | Low/P3 | UX/Accessibility | Star rerender mất focus | dashboard.ts:138-142,182; evidence:865-878 | Confirmed observed |
| PH-UX-007 | Medium/P2 | UX/IME | IME Enter đổi route | dashboard.ts:535; evidence:950-953 | Synthetic confirmed; physical unverified |
| PH-UX-008 | Medium/P2 | UX/Recovery | Sign-in chỉ hiện Failed to fetch | account-auth.ts:70-80; evidence:830-838 | Confirmed observed |
| PH-REL-001 | Medium | CI | format:check fail 3 files | package.json:9; workflow:23-25 | Confirmed |
| PH-REL-002 | Medium | CI | CLI lifecycle không cô lập XDG | scripts/cli-lifecycle.ts:5-23 | Confirmed |
| PH-REL-003 | Low–Medium | Testing | Web unit tests không chạy root/CI | scripts/test.ts:24-35; web Playwright testDir | Confirmed |
| PH-REL-004 | High/Potential | DevSecOps | Production profile thiếu D1/cron | worker/wrangler.jsonc; commands.ts:101-104 | Potential/unverified deployment |
| PH-REL-005 | Medium/Potential | Operations | Consumer skip/failure không observable | index.ts:297; consumers.ts:84,106 | Potential/conditional |
| PH-REL-006 | Medium/Potential | Operations | Akash observation journal không retention/fairness | index.ts:307-309; reconciliation.ts:176-242 | Potential/conditional |
| PH-REL-007 | Low–Medium | CI | Lint scope allowlist | biome.json:5-33 | Confirmed coverage gap |
| PH-SEC-005 | Medium/Potential | Abuse | Public Git traversal cost amplification | index.ts public SHA; legacy-read.ts:66-94 | Potential |
| PH-SEC-006 | Low–Medium/Potential | Auth abuse | Device authorization Sybil D1 growth | account-auth/index.ts:119-125; service.ts:175-196 | Potential |
| PH-SEC-007 | Medium/Potential | Provider security | Renewal bearer URL/timeout/body | renewal-port.ts:18-41 | Potential |
| PH-SEC-008 | Low/Potential | Supply chain | GitHub Actions tag-pinned | workflow:14-21,35 | Potential |
| PH-SEC-009 | Medium/Potential | Dependencies | bun audit non-zero | bun audit --json | Potential |
| PH-DOC-001 | Medium | Docs/Product | README ArDrive/Turbo/permanent stale | README.md:3; design.md:11,21,48 | Confirmed stale |
| PH-DOC-002 | Medium | Docs | Status/audit snapshots cũ | inventory:3; status:1; independent audit:3 | Confirmed stale |
| PH-DOC-003 | High | Policy/Docs | Docs nói quota chưa approved, migration seed limits | 0009_entitlement_versions.sql:42-56; quota.ts:12-38 | Confirmed discrepancy |

## Field template

Mỗi finding phải giữ các trường: ID, severity, domain, title, location/evidence, reproduction/scenario, expected vs actual, impact, root cause, recommendation, regression test, status. Chi tiết PH-FUNC/PH-GIT/PH-DATA ở FUNCTIONAL-AUDIT.md; PH-UX ở UX-UI-AUDIT.md; PH-SEC ở SECURITY-AUDIT.md; PH-REL ở RELIABILITY-AUDIT.md.

## Historical notes

Các lỗi lịch sử về revoked additional keys, usage pagination, site routing, verified journal và build cancellation đã được thu hẹp/sửa ở HEAD hiện tại, không ghi là open finding.
