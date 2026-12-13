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
