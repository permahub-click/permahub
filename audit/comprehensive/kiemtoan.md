# EXECUTIVE-SUMMARY — Kiểm toán Permahub

## Phạm vi và kết luận

Đối tượng là working tree tại HEAD 5146f4c2d3b6a74f23a663c3bce715580be94a74, nhánh main, ngày 12/12/2026. HEAD khớp origin/main công khai tại thời điểm kiểm tra; working tree ban đầu sạch. Chỉ các báo cáo và bằng chứng trong audit/comprehensive/ được tạo; không sửa mã ứng dụng, không deploy, không gọi giao dịch Irys/Akash, không dùng khóa thật.

Kết luận: Permahub có control plane nhiều tenant được thiết kế nghiêm túc, với chữ ký/nonce/idempotency, ACL, quota và provider boundaries fail-closed. Tuy nhiên đây chưa phải nền tảng developer công khai sẵn sàng production. Các lỗi P0/P1 hiện tại nằm ở thứ tự side effect Git, renewal contract, recovery nhiều khóa, accounting và điều khiển trên mobile. Nhiều domain mới chỉ có metadata/contracts hoặc fixture evidence; không có bằng chứng provider live.

## Kiến trúc thực tế

- Frontend: hai ứng dụng Astro static tại apps/web và apps/landing; Dashboard scripts ký browser envelope, giữ state workspace/resource và các workflow Sites, Fullstack, AppForge.
- API: Hono Cloudflare Worker tại packages/worker/src/index.ts; D1 lưu identity, workspace, project, product, command, reservation, audit/outbox, generation, release, workload và build state; Durable Objects giữ catalog/ref/object.
- Protocol: shared v2 dùng Ed25519, canonical request, timestamp, nonce, idempotency và expected version. D1 batch fence authorization và quota.
- Storage: legacy Arweave/Turbo reads và Irys Devnet writer/readback; native signer, receipt trust, gateway, publisher và policy là cổng độc lập.
- Compute/build: AppForge/Fullstack có immutable metadata, OCI digest contracts, build dispatch và Akash adapter boundary; trusted builder, registry, signer, observation và cleanup chưa được inject mặc định.
- CLI/Rust: key lifecycle, signed commands, static deploy, provider bridge và git-remote helper. Native Git push hiện có side effect trước admission.
- Deployment: beta wrangler có D1 và cron; default production wrangler không khai báo CONTROL_DB hoặc cron. Tác động production chưa xác minh.

## Điểm mạnh

- Typecheck đạt; lint đạt 113 files; Rust workspace tests đạt 13/13.
- Root isolated suite delegated report: Bun 150/150, Akash adapter 18/18, Worker 294/294, tổng 462 test; provider tests là fixture.
- Landing/docs browser suite đạt 10/10; Dashboard/Landing collector đạt 94 checks, 9 screenshot thật, pageErrors rỗng và không overflow trong các trạng thái đã thử.
- Auth protocol có PKCE/state/CSRF/device possession và active key/account checks; chưa thấy bypass auth/BOLA rõ trong scope tổng quát.
- Provider code phân biệt success, failure và unknown, bounded bodies, explicit network và không retry mutation mù.

## Sức khỏe theo miền

| Miền | Đánh giá |
|---|---|
| Control plane/metadata | Implemented, local/fixture evidence; live operational verification còn thiếu. |
| Identity/auth | Protocol tốt; browser key persistence copy sai; recovery nhiều owner key lỗi. |
| Bucket/Git | Reads/aliases có; upload ordering, v1 ACL sau transfer, quota accounting, reachability budget và branch semantics có lỗi. |
| Sites | Metadata/routing có; renewal publisher và live publication chưa hoạt động. |
| Fullstack/AppForge/build | Metadata/contracts; provider/runtime boundaries chưa nối. |
| UX/UI | Responsive geometry ổn; mobile Account/Workspace, partial failure và keyboard focus là blockers. |
| Security | Chưa có bypass chữ ký rõ; có resource abuse, legacy ACL và conditional provider/CI risks. |
| Production | Chưa đạt public provider-backed launch. |

## Top 10 ưu tiên

1. Sửa renewal HTTP whitelist và chuẩn digest; thêm HTTP integration tests.
2. Chặn Git upload trước admission; preflight ACL/quota/reservation hoặc staging có TTL và reconciliation.
3. Đưa toàn bộ native/v1 Git bytes vào storage attribution, daily quota và account authorization.
4. Sửa legacy v1 refs ACL sau workspace transfer/remove; actor phải có ACL hiện tại.
5. Sửa recovery finalize cho nhiều owner key và thêm regression.
6. Thêm requeue/reconcile cho renewal failed/prepared/unknown và policy lifecycle.
7. Sửa mobile Account/Workspace access dưới 1200px.
8. Giữ từng product resource result khi một query 503; không hiển thị workspace rỗng giả.
9. Sửa publish/reference/star/IME/network focus và ARIA flows.
10. Khóa release gates: format, XDG isolation, web unit tests, production config validation, action SHA pinning và dependency advisory triage.

## Giới hạn

Không có live cloud/provider transaction, production OAuth, WAF/rate-limit configuration, NVDA/VoiceOver/Safari/touch/physical IME hoặc visual image
review. Screenshot là capture thật nhưng model không hỗ trợ image input; nhận xét UI chỉ dựa DOM, geometry và interaction evidence.

---

# REMEDIATION-ROADMAP — Lộ trình khắc phục

## P0 — Data/provider correctness

| Task | Findings | Expected outcome | Dependencies | Complexity | Regression risk | Verification |
|---|---|---|---|---|---|---|
| R0.1 Renewal contract/digest | PH-FUNC-002,003 | Prepare/publish chạy được với canonical digest | Publisher API owner, digest decision | M | Medium | Loopback valid/unknown/auth/oversize plus Worker integration |
| R0.2 Git pre-admission | PH-GIT-001 | Denied/quota/stale push zero provider effects | Staging/reservation design | L | High | Fake uploader, crash after stage, cleanup/TTL |
| R0.3 Git accounting | PH-GIT-002,005 | Native/v1 objects counted once in storage/daily quota | R0.2, schema design | L | High | duplicate SHA, 1,600 closure, rollback, exhaustion |
| R0.4 Legacy ACL fence | PH-GIT-003 | Removed former owner cannot mutate refs | ACL transfer semantics | M | High | transfer/remove/A refs denied/B allowed |
| R0.5 Recovery multi-key | PH-DATA-002 | Finalize works for 0/1/n active owner keys | Recovery policy | M | Medium | D1 two-key and concurrent tests |
| R0.6 Renewal reconcile | PH-DATA-001 | Failed/prepared/unknown resume or manual attention | R0.1, provider idempotency | L | High | crash at each fence, restart, no duplicate publish |

## P1 — Production blockers

| Task | Findings | Expected outcome | Dependencies | Complexity | Regression risk | Verification |
|---|---|---|---|---|---|---|
| R1.1 Provider gates | PH-FUNC-001 | Irys/publisher/builder/registry/Akash have owners, policy and secrets | Approval, sandbox resources | XL | High | Non-production live lifecycle/fault matrix |
| R1.2 Renewal/storage lifecycle | PH-DATA-003 | Retention policy matches quota semantics | Product policy | L | Medium | repeated renewals and retirement/attribution tests |
| R1.3 Mobile account access | PH-UX-001 | Account/workspace controls at <1200px | Mobile dialog design | M | Medium | 2 workspace keyboard/touch matrix |
| R1.4 Partial resource loading | PH-UX-002 | Successful scopes stay visible; stale/error explicit | Resource state model | M | Medium | one-query 503/timeout/retry |
| R1.5 Deployment config gate | PH-REL-004 | Production deploy cannot omit D1/env/cron | Cloudflare resource review | M | High | static config lint, dry-run, DB/cron smoke |
| R1.6 Backup ACL/replay | PH-APP-001,002 | Current permission and terminal result on replay | Backup port semantics | M | High | remove member after admission, accepted→succeeded replay |

## P2 — UX/reliability/security

| Task | Findings | Expected outcome | Dependencies | Complexity | Regression risk | Verification |
|---|---|---|---|---|---|---|
| R2.1 Focus/ARIA/IME | PH-UX-004,005,006,007 | Focus/order/names/composition correct | Shared focus utility | M | Medium | keyboard, accessibility tree, physical IME |
| R2.2 Network recovery copy | PH-UX-008 | Transport errors actionable and retry-safe | Error taxonomy | S | Low | abort/timeout/503/credentials fixtures |
| R2.3 XDG isolation | PH-REL-002 | HOME/XDG/cache all fixture-scoped | CI runner | S | Low | read-only parent config |
| R2.4 Format and web units | PH-REL-001,003 | CI format green and web unit tests run | CI scripts | S | Low | root count and CI artifact |
| R2.5 Public Git abuse budget | PH-SEC-005 | Request-wide dedup/bytes/rate limits | Edge/API owner | M | Medium | repeated 256 SHA load |
| R2.6 Device cap | PH-SEC-006 | Pending auth growth bounded | WAF/metrics | M | Medium | unique keys/IPs, cleanup |
| R2.7 Observation retention | PH-REL-006 | Journal/outbox growth bounded | Retention/compliance | M | High | multi-day synthetic ticks |

## P3 — Docs/supply chain/long-term

| Task | Findings | Expected outcome | Dependencies | Complexity | Regression risk | Verification |
|---|---|---|---|---|---|---|
| R3.1 Truthful docs | PH-DOC-001,002,003,PH-GIT-007 | README/status/architecture/contracts match HEAD and policy | Product approval | S | Low | docs link/build and current-state table |
| R3.2 Pin actions | PH-SEC-008 | Full SHA refs and update process | Security policy | S | Low | CI policy lint |
| R3.3 SBOM/advisory | PH-SEC-009 | Installed versions mapped and upgraded | Compatibility review | M | Medium | audit/SBOM/build/E2E |
| R3.4 Git protocol contract | PH-GIT-006,007 | Names/default branch consistent across API/helper/server | Git protocol design | M | Medium | branch/name push/clone matrix |

## Dependency graph

R0.1 → R0.6 → R1.1. R0.2 → R0.3. R0.4 and R0.5 can run in parallel. R1.1 depends on R1.5 and policy provenance. R1.2 depends on product decision. R2.* can begin without provider work. R3.1 should follow R0/R1 decisions. No provider enablement before P0 and deployment gate.

## Definition of done

- Every provider effect has pre-effect authorization/quota fence and durable reconciliation.
- Unknown outcomes never silently retry or become success.
- Every UI operation has loading, partial failure, empty, permission, retry and keyboard/focus behavior.
- Clean checkout with isolated HOME/XDG/cache passes format, typecheck, tests, builds and browser suites.
- Numeric policy has approval identity/version/hash/time or returns POLICY_UNCONFIGURED.
- Docs identify exact commit/config/provider limits and do not promise unconfigured capabilities.

---

# FUNCTIONAL-AUDIT — Kiểm toán chức năng và tính đầy đủ

## Feature inventory

| Feature | Implementation hiện tại | Mức xác minh |
|---|---|---|
| Account/device auth | WorkOS/device routes, browser CryptoKey, CLI login, D1 devices/accounts/keys | Local/fixture; production provider chưa xác minh |
| Workspace/project/access | Signed commands, workspace/project/resource forms, role/invitation/transfer | Local/fixture |
| Bucket/Git | Legacy public reads, private signed reads, refs, objects, clone aliases | Read tests; native push có defects |
| Sites | Generation, release, channel, activation, rollback, hostname serving | Local/fixture; live publish chưa |
| FlashNS/legacy deploy | DO catalog, DNS/HTTP resolver, legacy deploy and link | Legacy compatibility |
| Fullstack | Release/spec/preview/stop/observation forms and tables | Metadata; provider unavailable mặc định |
| AppForge | Draft/reference/release/artifact/backup boundaries | Metadata; live backup/deploy unavailable |
| Builds | Source/config/build/log/cancel contracts and dispatch | Helpers/fixtures; builder chưa nối |
| Usage/quota | Entitlement, reservations, attribution, activity/operation queries | Local quota tests |
| Recovery | Configure/request/review/finalize D1 flows | Code có; multi-owner defect |
| Providers | Irys SDK boundary, readback, renewal, Akash observation/client | Fixture only, no live receipt/chain |

## Findings confirmed

### PH-FUNC-001 — High — Provider-backed lifecycle chưa hoàn chỉnh end-to-end

Evidence: packages/worker/src/modules/products/runtime.ts:23-31 chỉ tạo verifyGeneration khi gateway; packages/worker/src/modules/builds/API.md:22-30 yêu cầu approved policy, source verifier, dispatch, publisher/registry; providers/README.md:77-85 mô tả Akash transport/signer chưa có trong Worker. Metadata có thể được ghi nhưng Preview/build/backup/activation trả POLICY_UNCONFIGURED hoặc DEPENDENCY_UNAVAILABLE khi trusted ports thiếu. Không được hiển thị như deployment success.

Khắc phục: provision từng trusted port với policy/owner rõ, chạy sandbox lifecycle và fault matrix. Regression phải chứng minh immutable provider evidence trước status ready/verified.

### PH-FUNC-002 — High — Renewal publisher từ chối mọi request hợp lệ

Evidence: packages/providers/src/renewal-server.ts:56 gọi record(readJsonBody(req), []); packages/providers/src/validation.ts:11-16 từ chối mọi key không nằm trong danh sách rỗng. Reproduction loopback authorized POST /prepare với fields hợp lệ trả HTTP 422 Unknown field trước SDK. /publish cũng bị chặn.

Expected là /prepare whitelist source_generation_id, resource_id, source_manifest_sha256, gateway, contents; /publish whitelist generation_id, manifest_sha256, contents. Thêm HTTP server test cho valid/unknown/auth/oversize. Status Confirmed.

### PH-FUNC-003 — High — Worker và provider dùng digest representation khác nhau

products/contracts.ts:17 và reconciliation.ts:520-524 dùng digest bare 64 hex; renewal-port.ts:48-65 gửi content từ D1; providers/src/validation.ts:29-32 và renewal-server.ts:71 yêu cầu sha256: + 64 hex. Sau khi whitelist được sửa, valid D1 content vẫn bị provider từ chối. Chọn canonical boundary, chuyển đổi một lần ở adapter và test Worker-to-publisher round trip. Status Confirmed.

### PH-DATA-001 — High — Renewal failed/prepared bị scheduler loại vĩnh viễn

reconciliation.ts:426-430 chỉ chọn generation có NOT EXISTS storage_renewal_jobs; :488-494 claim trước policy/prepare; :706-718 đổi job sang failed hoặc outcome_unknown; không có requeue/reconcile path cho source generation. Policy tạm thời thiếu, crash sau claim hoặc timeout có thể khiến generation active không bao giờ được thử lại. Cần state machine có lease/next_run_at, explicit manual reconciliation cho unknown và idempotent resume. Status Confirmed.

### PH-DATA-002 — High — Recovery finalize nhiều owner key rollback

recovery.ts:355-362 UPDATE tất cả account_keys role owner active; commandResult/recovery guard tại recovery.ts:186-192 đòi changes()=1. keys.add và device enrollment tạo nhiều active owner keys hợp lệ. In-memory actual migrations: một owner finalize 201, hai owner finalize 409 và cả hai key vẫn active. Sửa guard thành changes()>0 hoặc target expected set; test 0/1/n keys. Status Confirmed.

### PH-DATA-003 — Medium — Renewal history tích lũy làm quota cạn dù retention generations nhỏ

migration 0016_storage_attribution.sql:5-45 tính mọi generation verified; migration 0002_products.sql:107-108 chặn xóa generation; quota.ts:132 cộng toàn bộ attribution. In-memory cycle với content 60 MiB và approved unlimited meter đạt 7 renewals, 8 verified generations, 480 MiB attribution rồi lần thứ tám tiếp theo fail ở quota dù active content chỉ 60 MiB; rollback_retention_generations=3 không có retirement path. Nếu đây là chủ ý tính lifetime storage, UI/policy phải nói rõ; nếu quota theo retention, cần retire/archive attribution. Status Confirmed lifecycle behavior, policy semantics cần quyết định.

### PH-GIT-001 — High — Push upload trước authorization/register

packages/git-helper/src/main.rs:827-839 gọi upload_object trước mutate objects.register. Worker coordinators.ts:115-124 và :155-164 mới validate/persist; v2 command admission không bao quanh provider effect. Viewer, stale key, quota-exhausted account hoặc native gate false có thể làm provider effect trước khi request bị từ chối. Cần preflight admission/reservation trước upload hoặc staging có TTL/cleanup; test denied path với fake uploader phải có zero upload.

### PH-GIT-002 — High — Native/v1 register bỏ qua storage attribution và v2 quota

coordinators.ts:118/124 chỉ kiểm tra feature flag/bindings và :155-164 ghi DO tables trực tiếp; migration 0016 view chỉ gồm generation, forge-backup, renewal. Route v1 register và legacy owner path không đi executeDomainCommand/dailyWriteQuota/storage guards. Với ENABLE_V2_IRYS_WRITE=true, key chưa claim hoặc legacy path có thể register native mapping mà không có account/daily/storage accounting. Gộp test native flag + unclaimed key + exhausted quota và reject hoặc route sang v2 admission.

### PH-GIT-003 — High — Legacy v1 refs không tôn trọng ACL sau workspace transfer/remove

transferWorkspace đổi workspace_access.owner_account_id và old owner role; removeMember gỡ membership nhưng không đổi legacy_owners. index.ts:242-254 và coordinators.ts:395 chỉ assertLegacyOwnerAuthorized, active account/key và visibility/lifecycle; identity.ts:257-261 không kiểm tra workspace ACL. Sau transfer A vẫn active key và public repo, A có thể đổi/xóa refs dù đã bị remove. Fix: resolve bucket/workspace và enforce current resourcePermission write cho v1 mutation, hoặc retire legacy write path. Test transfer A→B, remove A, signed v1 refs phải 403/404, B vẫn được phép. Status Confirmed-by-code, live deployment unverified.

### PH-GIT-004 — Medium — Reachability đọc quá nhiều blob làm clone public/private fail

legacy-read.ts:31-52 DFS tải từng object, cộng data bytes trước khi target return, giới hạn 64 MiB. Repro một commit/tree với 4 blob 20 MiB mỗi blob, tổng 80 MiB/6 objects, target a.bin vẫn 429 trước khi return; public traversal cũng fail khi cùng owner có sibling private/deleted. Cần dùng object_edges/reachability metadata hoặc bounded metadata traversal, không tải toàn bộ blob để kiểm tra ACL. Regression 80 MiB case.

### PH-GIT-005 — Medium — Push closure lớn vượt daily write quota bằng registration commands

Rust helper groups 16 objects per objects.register. Closure 1,600 objects tạo 100 register mutations, sau đó refs mutation thứ 101 vượt daily limit 100; branch-only push cũng có thể lặp register closure. Journal có thể deduplicate uploads nhưng không loại bỏ command quota. Cần batch admission/quota semantics theo push operation, hoặc reserve one operation and enforce bounded object batches internally. Regression 1,600 object closure and retry.

### PH-GIT-006 — Medium — Push đổi symbolic HEAD theo local branch, không theo remote default_branch

main.rs:844-851 lấy local HEAD; RepoCoordinator đổi symbolic HEAD theo mỗi push. API metadata default_branch không được dùng trong helper. Repro remote default main, local checkout feature, push feature → remote symbolic HEAD chuyển feature; fresh clone chọn sai branch. Fix server-controlled default branch semantics and test push branch/tag matrix.

### PH-GIT-007 — Medium — Repository name hợp lệ ở API nhưng không clone được bằng helper

products/contracts.ts:52-57 chấp nhận mixed case và 100 chars; handles.ts:195-204 chỉ tạo clone URL khi helper-compatible; HANDLES.md:23 yêu cầu lowercase Git slug tối đa 63. Tạo My.Repo có thể thành công nhưng clone_url null. Chia sẻ contract hoặc reject sớm với lỗi transport rõ; test uppercase, >63, alias.

### PH-APP-001 — Medium/Conditional — AppForge backup thiếu current resource ACL fence

In-memory actual router test: collaborator được admit backup, sau đó bị remove khỏi workspace; dispatchForgeBackupEvent vẫn gọi injected publisher một lần và command succeeded. forge-backup.ts:64/77 recheck actor account/key/auth_version nhưng không gọi current resourcePermission; builds/delivery.ts:33-37 có fence này. Runtime backup port hiện unconfigured nên external effect chưa xảy ra. Fix current permission guard immediately before publication; regression remove membership after admission.

### PH-APP-002 — Medium — Command replay trả result cũ sau async state update

In-memory test: backup command initially accepted, dispatch later updates command status succeeded but stored result.status remains accepted; commands.ts:252-266 replayCommand trả JSON row.result cũ. User retry with same idempotency key can receive stale accepted despite operation completed. Fix atomically update result JSON with state or make query/replay derive current operation state; regression accepted→succeeded/failed replay.

## CLI/Dashboard consistency

CLI và Dashboard dùng signed v2 nhưng native Git helper có effect ordering riêng; CLI static deploy cố ý fail trước activation tại packages/cli/src/upload.ts:55-56. Dashboard resource index all-or-nothing còn API product queries độc lập; xem UX report.

## Provider matrix

| Capability | Trạng thái |
|---|---|
| Irys SDK/receipt verifier | Smoke/fixture; không có live upload/receipt |
| Irys readback | Code bounded/hash; gateway/trust/retention chưa |
| Renewal publisher | Confirmed broken trước SDK |
| Akash observation | Contract/client; no live chain |
| Akash lifecycle | Wrapper/metadata; no signer/effect |
| OCI/build | Contracts/dispatch; no builder/publisher/registry |

## Giới hạn

Không provider transaction, production data, real-money operation hoặc destructive migration. Fixture success không phải live integration.

---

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

---

# SECURITY-AUDIT — Threat model và kiểm soát bảo mật

## Threat model và trust boundaries

Browser/CLI/Rust helper là untrusted clients; Worker/D1 là policy authority; Durable Objects là catalog/ref/object boundary; Irys/publisher/gateway/OCI/Akash/WorkOS là external providers; public Git/site reads phải chịu abuse. Provider timeout/ambiguous outcome không được coi là success hoặc retry mutation mù. Permanent storage content là public/plaintext theo warning hiện có.

## Confirmed/high findings

### PH-SEC-001 — High — Git bytes có thể được upload trước authorization/quota

main.rs:827-839 upload_object trước objects.register. Worker admission/ACL/quota ở coordinators.ts:115-124,155-164 và v2 command guards không bao quanh provider effect. Viewer/stale key/native gate false có thể gây side effect trước reject. Đây là business-logic/resource abuse finding; live provider effect chưa xác minh. Fix admission/reservation trước effect hoặc bounded staging. Regression fake uploader zero calls when denied.

### PH-SEC-002 — High — Native/v1 registration bypasses storage/daily accounting

coordinators.ts:118/124 chỉ gate feature/bindings; :155-164 ghi object tables. migration 0016_storage_attribution.sql:5-45 không có Git object rows. v1 route/assertLegacyOwnerAuthorized path không executeDomainCommand/dailyWriteQuota/storage guards; với ENABLE_V2_IRYS_WRITE=true native mapping có thể được register bởi legacy/unclaimed path mà không ghi v2 usage. Bắt buộc account/resource admission, reservation và attribution hoặc tắt legacy native register. Regression flag on + unclaimed key + exhausted quota.

### PH-SEC-003 — High — Legacy v1 refs có thể bỏ qua workspace ACL sau transfer/remove

transferWorkspace đổi owner ACL nhưng legacy_owners không đổi; removeMember chỉ gỡ membership. index.ts:242-254 và coordinators.ts:395 chỉ kiểm tra legacy owner active/visibility/lifecycle; identity.ts:257-261 không current workspace permission. Sau A→B transfer và remove A, active A key vẫn có thể update/delete refs public. Fix current resourcePermission write check hoặc retire v1 mutation. Regression transfer/remove then signed v1 refs denied, B allowed. Status confirmed by code, live deployment unverified.

### PH-SEC-004 — High — Recovery nhiều owner key không finalize

recovery.ts:358 UPDATE tất cả owner keys active; commandResult guard changes()=1. Two-owner actual D1 reproduction returns 409 and keeps two active keys. Sửa guard semantics and test concurrency.

## Potential findings

### PH-SEC-005 — Medium — Public Git traversal có thể khuếch đại tải đọc

index.ts nhận tối đa 256 SHA; legacy-read.ts:66-94 scan owners/public repos và mỗi DFS giới hạn riêng 4096 objects/64 MiB, không dedup/request-wide budget. Repeated hashes/many public owners có thể làm lặp storage reads; private objects vẫn bị policy từ chối trong code đã đọc. Thêm dedup, request-wide budget, cache/rate limit. Edge/WAF chưa kiểm tra.

### PH-SEC-006 — Medium — Renewal bearer token URL/timeout/response hardening thiếu

renewal-port.ts:18-41 chỉ kiểm tra biến nonempty, gửi Bearer token và fetch default; không HTTPS-only validation, redirect:error, timeout hoặc bounded response JSON. Sai cấu hình HTTP có thể lộ token; provider treo/response lớn gây resource pressure. Production env chưa kiểm tra. Thêm URL validation, timeout, bound/schema.

### PH-SEC-007 — Low–Medium — Device authorization Sybil có thể làm phình D1

account-auth/index.ts:119-125 rate limit IP nếu CF-Connecting-IP; service.ts:175-196 rate limit mỗi key và insert row. Key/IP phân tán có thể bypass các limit cục bộ; edge WAF/global pending cap chưa xác minh. Thêm global pending cap, edge rate limit, cleanup metrics.

### PH-SEC-008 — Low — GitHub Actions tag-pinned

validate.yml:14-21,35 dùng action tags/stable thay vì full SHA. permissions contents:read giới hạn impact nhưng supply-chain risk vẫn tồn tại. Pin SHA và policy lint.

### PH-SEC-009 — Medium — Dependency audit non-zero

bun audit --json trả advisories cho Astro, Vitest/@vitest/mocker, undici, sharp, ws, zod và transitive packages. Reachability từng advisory chưa chứng minh; cần SBOM/version mapping, upgrade và regression.

## Controls observed

v2 envelope bind method/path/action/environment/account/key/payload; currentPrincipal checks active account/key; nonce/idempotency/expected-version D1 fences; browser PKCE/state/CSRF/device proof tests; bounded body/explicit network/redirect:error in adapter; static gateway responses set nosniff/CSP sandbox in index.ts:146-150 and :195-196. Không phát hiện auth bypass/BOLA/XSS/CSRF/SSRF rõ trong scope tổng quát.

## Safe security test plan

1. Fake uploader denied push => zero effect.
2. Private/public traversal repeated SHA => request-wide budget.
3. Unique device keys => pending cap/cleanup.
4. Publisher HTTP/redirect/timeout/oversize negative tests.
5. Two owner key recovery.
6. CI SBOM/advisory/action-SHA policy.

## Giới hạn

Không kiểm tra WAF, Cloudflare secret bindings, production state, real-money/provider operations, OAuth production hay live TLS. Potential findings không được trình bày như exploit đã chứng minh.

---

# UX-UI-AUDIT — Kiểm toán trải nghiệm, giao diện và accessibility

## Evidence

Đã chạy Astro local Dashboard 127.0.0.1:14329 và Landing 127.0.0.1:14330 bằng Chromium Playwright; authenticated/API states là fixtures loopback, mọi origin ngoài loopback bị chặn. Collector ghi 94 checks, 9 screenshot thật, pageErrors rỗng trong audit/comprehensive/evidence/frontend-browser-evidence.json. Supplemental evidence ghi browser device persistence và computed contrast. Screenshot không được visual-review vì model không hỗ trợ image input; nhận xét dưới đây dựa DOM, geometry và interaction.

Landing/docs suite đạt 10/10 gồm links, search keyboard, clipboard fallback, mobile menu, no-JS, 200% text và text-spacing. Dashboard geometry không overflow tại 320/390/768/1440 trong các trạng thái đã thử.

## Findings

### PH-UX-001 — P1/High — Mobile mất Account/Workspace sau khi kết nối

AppShell.astro:27 đặt workspace switcher trong sidebar; global.css:401-405 ẩn sidebar dưới 1200px; navigation dialog không có account opener. Evidence JSON:881-906 đo visible account opener 0 ở 320/768/1199, 1 ở 1200; workspace selector hidden. Mobile menu JSON:909-916 chỉ có Overview/products/Activity/Usage/Settings. Người dùng tablet/mobile không đổi workspace thứ hai hoặc mở account/disconnect bằng UI thường. Thêm account/workspace button có accessible name vào mobile header/menu, mở dialog hiện có; test 2 workspaces tại 320/768/1199 bằng keyboard.

### PH-UX-002 — P2/Medium — Một product query lỗi làm mất toàn bộ resource index

dashboard.ts:366-385 dùng Promise.all và chỉ commit resources ở :386-397 sau khi mọi product query thành công. Evidence JSON:841-844: services 503, sites/appforge/bucket có rows nhưng resourceLinks=0 và copy “0 resources”; retry sau đó hiển thị 4. Dùng allSettled/merge per scope, stale marker/retry riêng, không hiển thị empty CTA trong cold refresh. Regression one-query-503.

### PH-UX-003 — P2/Medium — Copy key memory-only sai với browser sign-in

LandingPage.astro:104, navigation.ts:34, dashboard.ts:458 nói key in page memory/clears reload. account-auth.ts:37-59 lưu CryptoKey + assignment trong IndexedDB. Supplemental JSON:26-44 cho thấy reload vẫn connected, keyPresent/nonExportable/assignment true. Phân biệt browser device key saved on device với CLI import page-memory-only; “Forget this browser key” phải là cách xóa browser credential. Regression browser sign-in reload/forget và CLI import reload.

### PH-UX-004 — P2/Medium — Publish Review bỏ qua checkbox trong focus order

dashboard.ts:849-865 đổi step nhưng không focus; GuidedWorkflows.astro:31-32 đặt review/checkbox trước button. Evidence JSON:919-936 focus vẫn #publication-next; Tab rời form/dev toolbar; JSON:939-947 lỗi unchecked không có aria-invalid/relationship. Focus heading/review khi vào step; Tab tới checkbox rồi Publish; aria-describedby/aria-invalid. Test keyboard-only.

### PH-UX-005 — P2/Medium — Xóa AppForge reference mất focus và sai numbering

references.ts:54-62 rebuild legends nhưng label remove đặt lúc tạo. Evidence JSON:956-970: sau Space focus BODY, legends 1/2 nhưng labels 2/3. Focus row kế tiếp/trước hoặc Add; recalc accessible name hoặc dùng artifact path. Test đầu/giữa/cuối.

### PH-UX-006 — P3/Low — Star rerender toàn bộ list làm mất focus

dashboard.ts:138-142 và :182 replaceChildren. Evidence JSON:865-878 focus button trước Space, sau BODY, aria-pressed true. Patch tại chỗ hoặc restore focus by resource key; test Star/Unstar.

### PH-UX-007 — P2/Medium — Find xử lý Enter đang IME composition như chọn route

dashboard.ts:535 không guard isComposing/keyCode 229. Evidence JSON:950-953 synthetic composing Enter cancel event, đóng Find, chuyển /sites. Physical IME chưa thử; docs search đã có pattern ở apps/landing/e2e/docs.spec.ts:75-93. Chia sẻ composition guard, test synthetic + physical IME.

### PH-UX-008 — P2/Medium — Network sign-in chỉ hiện Failed to fetch

account-auth.ts:70-80 ném transport Error; evidence JSON:830-838 click Sign in khi local endpoint unavailable thấy đúng “Failed to fetch”. Map timeout/abort/503 thành copy thân thiện, retry rõ, giữ identity-file alternative và không duplicate pending authorization. Test abort/timeout/503.

## Các kết quả tốt

- DOM scan không thấy visible input/select/textarea thiếu label/name trong trạng thái đã chạy.
- Native dialogs mở bằng keyboard, Escape đóng và trả focus opener.
- Retry resource và empty filter hoạt động trong fixture; form giữ dữ liệu khi lỗi publish.
- Computed contrast sample không tìm candidate thấp ở 6 pages desktop light/dark; bỏ qua alpha/compositing/hidden/disabled/unknown background, không phải WCAG certification.

## Chưa xác minh

VoiceOver/NVDA, Safari/Firefox, touch hardware, 400% zoom, physical IME, visual aesthetics/overlap từ ảnh, production OAuth, live provider, WAF/rate limits và TLS. Không dùng screenshot để khẳng định typography/color/spacing.

---

# RELIABILITY-AUDIT — Reliability, maintainability và vận hành

## Validation record

| Check | Result |
|---|---|
| bun run typecheck | Pass; hai non-fatal hints: deprecated keyCode và unused currentRepo |
| bun run lint | Pass, 113 files trong allowlist |
| bun run format:check | Fail ở apps/web/e2e/auth-redirects.spec.ts, apps/web/src/scripts/workspace.ts, packages/cli/src/git-auth.ts |
| bun run test | Delegated report: Bun 150/150, Akash 18/18, Worker 294/294; tổng 462 |
| cargo test --workspace --locked | Pass 13/13 |
| web/landing/CLI build | Pass, 37 assets mỗi frontend và CLI bundle |
| test:docs | Pass 10/10 |
| test:e2e | Delegated rerun với XDG fixture: pass 50/50; direct parent run bị Wrangler read-only config |
| test:cli:e2e | Initial XDG failure; rerun isolated XDG pass |
| browser collector | Pass 94 checks, 9 screenshots, pageErrors rỗng |

## Findings

### PH-REL-001 — Medium — CI format gate đang fail

package.json:9 gọi biome format ., workflow validate.yml:23-25 gọi format:check. Current command fail đúng ba file ở trên. CI đỏ dù lint/typecheck/test pass. Chỉ format trong reviewed change rồi rerun toàn bộ gate. Confirmed.

### PH-REL-002 — Medium — CLI lifecycle không cô lập XDG config

scripts/cli-lifecycle.ts:5-7 đặt HOME vào fixture nhưng runtimeEnvironment:14-23 không đặt XDG_CONFIG_HOME/cache. Wrangler đã thử ghi ~/.config/.wrangler và fail EROFS; rerun temp XDG pass. Đặt XDG paths trong fixture, assert no outside writes. Confirmed.

### PH-REL-003 — Low–Medium — Web unit tests bị bỏ khỏi root/CI suite

scripts/test.ts:24-35 không chạy apps/web/src/scripts/log-viewer.test.ts và operation-polling.test.ts; Playwright testDir là apps/web/e2e. Chạy trực tiếp pass nhưng regression có thể lọt. Add explicit web unit command. Confirmed.

### PH-REL-004 — High/Potential — Default production Worker thiếu D1/cron

packages/worker/wrangler.jsonc không có d1_databases CONTROL_DB, CONTROL_ENVIRONMENT hay triggers.crons; beta config có. package worker deploy dùng default wrangler. commands.ts:101-104 trả 503 khi thiếu DB/environment; index.ts:290-304 scheduler cần cron. DEVELOPMENT.md:29 nói production chưa provision D1, nên tác động deployed unverified. Thêm config validation/deploy refusal và smoke check. Potential deployment gap.

### PH-REL-005 — Medium/Potential — Scheduled consumer bỏ qua skip/failure observability

index.ts:297 catch chỉ console.error và Promise results bị bỏ; consumers.ts:84/106 trả skipped khi adapter/pipeline thiếu nhưng scheduler không ghi metric/result; credential cleanup catch không ghi failure. Consumer có thể chạy “thành công” mà backlog không được dispatch. Thêm structured logs/metrics cho claimed/retried/failed/skipped, backlog alerts và test missing adapters.

### PH-REL-006 — Medium/Potential — Akash observation journal/outbox không retention/fairness

index.ts:307-309 chọn ORDER BY id LIMIT 25 không cursor/expired filter; reconciliation.ts:176-242 ghi immutable evidence/latest/audit/outbox; migration 0003 có delete guard; không tìm retention/compaction. Với 25 workloads/5 phút có thể ~7,200 observation sets/ngày khi adapter bật. Default quota 25 khiến starvation hiện tại conditional. Thêm paging/fairness, retention/export và multi-day simulation. Potential.

### PH-REL-007 — Low–Medium — Lint coverage chỉ là allowlist

biome.json:5-33 liệt kê incremental files, preset none và rules hạn chế. bun run lint pass chỉ chứng minh 113 files. Mở rộng source/test scope hoặc thêm full lint; Rust cargo fmt/clippy gate. Confirmed coverage gap.

## Maintainability/operations

Composition root index.ts ghép legacy routes, product routers, auth, provider ports và cron. executeDomainCommand là strength nhưng recovery/legacy commandResult có transaction pattern riêng gây guard inconsistency. Tests rộng nhưng fixtures không chứng minh billing, receipt, retention, chain state. Không có automatic Cloudflare deploy workflow; production config gate chưa có; provider unknown/outbox/manual_attention không có evidence metrics/alerts.

## Definition of done

Clean checkout với HOME/XDG/cache isolated; format/typecheck/lint/tests/build/browser pass; web unit tests explicit; config static validation; provider effects có pre-effect fence và durable reconciliation; metrics cho unknown/backlog; docs nêu đúng commit/config/provider limits.
