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
