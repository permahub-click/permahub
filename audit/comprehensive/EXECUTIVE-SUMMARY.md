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

Không có live cloud/provider transaction, production OAuth, WAF/rate-limit configuration, NVDA/VoiceOver/Safari/touch/physical IME hoặc visual image review. Screenshot là capture thật nhưng model không hỗ trợ image input; nhận xét UI chỉ dựa DOM, geometry và interaction evidence.
