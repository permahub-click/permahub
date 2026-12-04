# PERMAHUB — KIỂM TOÁN KỸ THUẬT ĐỘC LẬP

**Đối tượng:** working tree tại `/home/bernieweb3/projects/permahub`, HEAD `3ca0b196455b376a2765cbf155b812ffc92385c6`. Báo cáo kiểm toán cả thay đổi tracked lẫn code untracked đang hiện diện, không chỉ commit HEAD. Mốc 04/12/2026 trong tài liệu được hiểu là ngày 4 tháng 12 năm 2026 (`2026-12-04`).

**Phương pháp và ranh giới bằng chứng:** kiểm tra tĩnh mã nguồn, SQL, cấu hình, test và lịch sử Git liên quan; không thực thi code dự án. Đã đọc đầy đủ ba tài liệu authoritative trước khi kiểm tra implementation, rồi toàn bộ các tài liệu tiếp theo được yêu cầu. Không chạy test/typecheck/lint/build, migration, package install, browser, upload, giao dịch hoặc deployment. Không gọi endpoint bên ngoài. Không truy cập, `stat`, tìm kiếm, tạo lại hay phục hồi thư mục khóa bị mất. File báo cáo này là đầu ra được tạo; không sửa application code, cấu hình, Git hoặc tài liệu authoritative.

**Quy ước:** `path:line` là vị trí bằng chứng trong working tree được đọc. “Có implementation” nghĩa là đã truy vết logic; không tự động nghĩa là đã chạy thành công. Test được đọc là bằng chứng về kịch bản/fixture, còn số lượng test “passed” trong báo cáo cũ chỉ là lời báo cáo lịch sử chưa được kiểm toán này chạy lại. Không có workflow provider live nào được xác minh độc lập trong lần kiểm toán này.

## Phần 1 — Kết luận điều hành

**Permahub hiện là control plane có persistence và authorization đáng kể, cùng các thư viện tích hợp và client thực; chưa phải sản phẩm bốn domain vận hành end-to-end trên hạ tầng thật. Chưa sẵn sàng vận hành thực tế.** Không có cơ sở để gán một phần trăm hoàn thiện chung: metadata, sự đúng đắn của giao dịch D1, giao thức SDK và vận hành provider là các mức hoàn thiện khác nhau.

Các phần có logic thật:

- Signed v2 với domain separation, method/path/action/environment/actor/payload binding; claim bằng chứng sở hữu khóa; current-key authorization; guards trong batch D1; nonce, semantic idempotency, CAS, reservations, audit/outbox và private queries.
- Metadata có persistence cho cả bốn domain: Bucket/repository/generation, Site/release/channel/history, Fullstack release/workload desired state, AppForge draft/release/reference/link. Đây không phải state chỉ tồn tại trong browser.
- Git legacy có object verification, public reads, ref CAS all-or-none và ancestry checking. Static legacy có manifest routing, rollback và binding tương thích. Khả năng truy xuất bytes lịch sử hiện còn trên gateway thực chưa được kiểm tra.
- Native Irys SDK writer có signing/quote/balance/journal/receipt/readback logic; Worker có verifier đọc từng object bằng stream, kiểm size/SHA-256 và lưu evidence. Hai đường này chưa tạo thành một pipeline publication/accounting/activation đầy đủ.
- Build có archive validation, immutable source/config, admission, dispatch/reconciliation helpers, signature/provenance verifier và OCI reader. Akash có adapter xác thực, SQLite journal và chain deployment reader. Dashboard/CLI gọi API thật cho metadata và hiển thị blocker.

Các phần mới có bằng chứng fixture hoặc chưa nối runtime:

| Chuỗi | Trạng thái thực |
| --- | --- |
| Native storage publication | SDK integration tồn tại; receipt test dùng chữ ký RSA local, readback dùng fixture. Không có receipt/upload Devnet thật được xác minh ở đây. |
| Git native push | Có đường uploader → v1 register, trái với mô tả “deliberately blocked” trong `IMPLEMENTATION-STATUS.md`; thiếu generation/quota integration. Chỉ thiếu cấu hình không phải là containment bằng code. |
| Site v2 activation | Có CAS/evidence trong D1; hostname serving vẫn đọc legacy catalog/manifest. CLI publication bị chặn rõ trước upload. |
| Fullstack Preview | Có desired state/intents và fixture admission; runtime không cài `admitPreview`. Adapter create/update/stop luôn trả blocked. Không có signer/transaction executor. |
| Source → build → registry | Có protocol/client/verification; không có sandbox supervisor và trusted publisher thực thi/push image trong repository. Runtime router không cấu hình pipeline. |
| AppForge | Draft và immutable metadata release thực; verify references, backup và deployment association live bị chặn. Không có complete binary backup. |
| Renewal/expiry | Renewal/backup trả lỗi chủ động; ngày 52/56 chỉ là target metadata. Expiry helper chỉ tạo stop intent; không đóng lease hay settle liability. |

**Rủi ro lớn nhất:** sự cố mất key chưa có kết luận forensic độc lập và recovery authority chưa được triển khai; native Git có đường đi khác với containment được tài liệu tuyên bố; nếu bật chi tiêu/provider trước khi có consumer, signer, confirmation và cleanup thì hệ thống có thể ghi dữ liệu hoặc tạo nghĩa vụ bên ngoài mà control plane không hoàn tất được vòng đời. Hiện các blocker mặc định ở Fullstack/build giúp hạn chế rủi ro đó, nhưng không thay thế phần implementation còn thiếu.

Không phát hiện bằng chứng đủ để tuyên bố có bypass chữ ký v2 hoặc cross-tenant exploit đang được khai thác. Các finding High dưới đây bao gồm release blockers và nguy cơ mất dữ liệu, không đồng nghĩa tất cả đều là lỗ hổng có thể khai thác từ xa. Không có finding Critical về exploit được khẳng định khi thiếu bằng chứng.

## Phần 2 — Danh sách phát hiện

Có **26 finding**. Các lỗi cần chú ý ngay ngoài missing integration là PH-01 (native Git gate/accounting), PH-02 (legacy writes sau rotation), PH-20 (repeated chunk/verified-upload retry), PH-21 (build submit bị mất sau pre-effect crash), PH-22 (cancel không terminal) và PH-24–25 (Dashboard context/retry recovery). Mức độ đánh giá theo tác động khi đường code tương ứng được sử dụng; finding dormant/unconfigured được ghi rõ, không được mô tả như exploit đã xảy ra.

### PH-01 — Native Git write không bị chặn như báo cáo, và đi ngoài generation/accounting

| Trường | Nội dung |
| --- | --- |
| ID | PH-01 |
| Mức độ | **High** |
| Thành phần | Rust Git helper, CLI uploader, Worker legacy registration |
| File | `packages/git-helper/src/main.rs:321`, `:345`, `:527`; `packages/cli/src/upload.ts:38`, `:42`; `packages/providers/src/uploader.ts:153`; `packages/worker/src/coordinators.ts:149` |
| Function | `push`, `Api::upload_object`, `Api::upload`, `storageUpload`, `assertNativeActivation`, catalog `/register` |
| Bằng chứng | Khi có object thiếu, Rust gọi `storage-upload`, đặt `Module=Bucket`, nhận native locator rồi ký `/api/v1/bucket/objects/register`. Gate CLI chỉ từ chối `Module === 'Deploy'`; `storageUpload` gọi trực tiếp `publishFromEnvironment`. Register v1 cho phép `backend=irys,network=irys-devnet`, readback rồi insert object. Không có lookup account reservation hay required active generation trên đường này. |
| Tác động | Nếu operator cấu hình writer hợp lệ, đường này có thể upload thật và register ngoài v2 generation/usage lifecycle. Per-write price cap/balance vẫn tồn tại, nhưng không phải cumulative/account authorization. Chưa có bằng chứng đã xảy ra upload. Tuyên bố chặn Git writes trong status không đúng với mã. |
| Khuyến nghị | Đặt gate rõ trước mọi Git upload mới cho đến khi có bounded upload authorization/reservation, receipt journal và generation association. Sau đó nối registration/ref lifecycle; giữ legacy reads. Thêm regression “configured native writer vẫn không được gọi khi integration chưa sẵn sàng”. |

### PH-02 — Rotation giữ alias đọc nhưng chưa giữ khả năng ghi Git/static của alias cũ

| Trường | Nội dung |
| --- | --- |
| ID | PH-02 |
| Mức độ | **High** |
| Thành phần | Identity lifecycle, v1 compatibility, Git/CLI |
| File | `packages/worker/src/modules/control-plane/identity.ts:118`, `:223`; `packages/worker/src/index.ts:101`; `packages/cli/src/index.ts:57`; `packages/worker/src/modules/products/router.ts:220` |
| Function | `changeKey`, `assertLegacyOwnerAuthorized`, v1 refs handler, `git-sign` |
| Bằng chứng | Rotation thu hồi key cũ; v1 refs đòi `e.owner` khớp owner trong remote; `git-sign` dựng owner từ public key đang dùng. Key mới không thể ký như key cũ. V2 product router có repo metadata nhưng không có command refs/update để authorize key mới đối với stable legacy alias. Legacy deploy/binding cũng ký theo key owner gốc. |
| Tác động | Rotation thực sự chặn key cũ, nhưng key mới không tiếp tục ghi vào namespace legacy cũ qua luồng client hiện tại. Read URL còn tồn tại; khả năng vận hành không được bảo toàn đầy đủ. Test rotation hiện chỉ chứng minh old-key denial và public reads, không chứng minh new-key write vào alias cũ. |
| Khuyến nghị | Triển khai v2 compatibility command authorizing current account key → immutable alias, với DO command receipt/idempotency. Không cho key mới giả chữ ký owner cũ; không mở lại revoked key. Hoàn thành cross-client rotation regression trước khi quảng bá lifecycle hoàn chỉnh. |

### PH-03 — Key authority đã mất theo biên bản; cơ chế recovery chưa tồn tại

| Trường | Nội dung |
| --- | --- |
| ID | PH-03 |
| Mức độ | **High**; hậu quả có thể vĩnh viễn nếu đó là bản khóa duy nhất |
| Thành phần | Key storage, incident response, identity recovery |
| File | `KEY-DIRECTORY-INCIDENT.md:3`; `packages/cli/src/keys.test.ts:166`; `packages/worker/src/modules/control-plane/router.ts:156`; `packages/worker/src/modules/control-plane/identity.ts:173` |
| Function | Test symlink/permission cleanup; identity query/revoke |
| Bằng chứng | Biên bản ghi nhận recursive deletion ngoài fixture, không recovery và không biết chính xác nội dung trước sự cố. HEAD của `keys.ts` dùng `join(homedir(), '.permahub')`; bản hiện tại dùng runtime HOME. API identity trả `recovery.status=POLICY_UNCONFIGURED`; route recovery configure/request/finalize chưa được triển khai. |
| Tác động | Không có cơ chế server-side đã triển khai để khôi phục authority khi mất mọi active key. Không được suy ra rằng tạo identity mới sẽ lấy lại owner cũ. Audit không truy cập đường dẫn đã mất và không độc lập xác minh trạng thái filesystem hoặc bản sao khóa. |
| Khuyến nghị | Giữ nguyên cấm recovery tự động; lưu evidence sự cố và quy trình administrator/backup tách biệt. Thiết kế pre-enrolled recovery theo phê duyệt Founder, đồng thời harden test isolation theo PH-04. Không coi recovery tương lai là cách phục hồi khóa đã mất nếu chưa enrollment. |

### PH-04 — Containment test tốt hơn nhưng chưa là sandbox filesystem/credential hoàn chỉnh

| Trường | Nội dung |
| --- | --- |
| ID | PH-04 |
| Mức độ | **Medium** |
| Thành phần | Test runner, filesystem cleanup |
| File | `scripts/test.ts:7`, `:31`, `:45`, `:54`; `packages/cli/src/keys.test.ts:10`, `:19`, `:169`; `packages/cli/src/cli.test.ts:15`; `packages/providers/test/storage.test.ts:125`; `packages/akash-adapter/test/adapter.test.mjs:79`; `scripts/cli-lifecycle.ts:18`, `:237` |
| Function | Root launcher, fixture setup/teardown, `cleanupFixture` |
| Bằng chứng | Root subprocess HOME được đặt trước import và cleanup root có realpath/prefix guard. Key test có assertion trước mutation và trước recursive delete. Nhưng runner vẫn spread toàn bộ `process.env`; không bỏ absolute provider config hoặc cloud credential biến môi trường. Một số cleanup khác chỉ dùng biến `mkdtemp` trực tiếp, chưa có guard thống nhất; package test/direct `bun test` bỏ qua root launcher. Lifecycle script riêng có xóa `PERMAHUB_IRYS_CONFIG`, root runner thì không. |
| Tác động | Chưa thấy đường cleanup hiện tại trực tiếp xóa `.permahub` thật; rủi ro giảm đáng kể. Tuy nhiên HOME isolation không chặn absolute paths, inherited credentials, symlink race hoặc network effects từ test tương lai. Không thể chứng minh “mọi test không tác động host” chỉ bằng prefix. |
| Khuyến nghị | Chạy test trong OS/container sandbox với host home không mount/readonly, không credential thật, network deny mặc định; env allowlist; fixture helper chung với generated root marker, realpath/inode ownership và cleanup chỉ root đã cấp. Chặn direct key tests khi thiếu fixture context. Không dùng real key directory làm target rm. |

### PH-05 — Cấu hình triển khai hiện tại không bật authority v2; mất binding có thể làm v1 bỏ registry guard

| Trường | Nội dung |
| --- | --- |
| ID | PH-05 |
| Mức độ | **High** |
| Thành phần | Worker configuration, authorization migration |
| File | `packages/worker/wrangler.jsonc:1`; `packages/worker/wrangler.local.jsonc:6`; `packages/worker/src/modules/control-plane/commands.ts:20`; `packages/worker/src/modules/control-plane/identity.ts:224` |
| Function | `controlDatabase`, `assertLegacyOwnerAuthorized` |
| Bằng chứng | Config triển khai có KV/DO nhưng không `CONTROL_DB`, `CONTROL_ENVIRONMENT` hoặc cron. Config local có D1. V2 fail 503 khi thiếu DB/environment; legacy guard `if (!env.CONTROL_DB) return` để giữ cài đặt chưa opt-in. |
| Tác động | Không thể triển khai nguyên cấu hình hiện có rồi coi bốn domain/v2 hoạt động. Nếu một installation đã claim/revoke mà mất binding do rollback/misconfig, đường v1 không có bằng chứng opt-in để fail closed. Không khẳng định đây là trạng thái Cloudflare đang chạy: không đọc hạ tầng live. |
| Khuyến nghị | Cấu hình Sandbox riêng với D1/migrations/authority marker và controlled cutover; deployment validation bắt buộc binding sau opt-in. Preserve installations v1 thật sự chưa migrate, nhưng phân biệt chúng với migrated authority đang unavailable. Rehearse backup/restore trước bật writes. |

### PH-06 — Site activation v2 không thay đổi hostname phục vụ nội dung

| Trường | Nội dung |
| --- | --- |
| ID | PH-06 |
| Mức độ | **High** |
| Thành phần | Static Sites, routing, CLI |
| File | `packages/worker/src/modules/products/domain.ts:398`; `packages/worker/src/index.ts:41`, `:62`; `packages/worker/src/core.ts:97`; `packages/cli/src/upload.ts:38` |
| Function | `activateSite`, hosting middleware, `pathManifest`, `assertNativeActivation` |
| Bằng chứng | Activation ghi `site_channels` và history/evidence D1. Hosting tìm domain legacy rồi `manifest_tx_id` hoặc legacy repo refs; không resolve D1 site/channel/generation. CLI Deploy từ chối publication native. |
| Tác động | Có thể hoàn tất thay đổi channel metadata mà website trên hostname vẫn không đổi. UI có cảnh báo điều này, nhưng chức năng deploy Site end-to-end chưa hoàn tất. |
| Khuyến nghị | Site-bound hostname authority/version mapping; serving resolve release + verified active generation với explicit locator. CAS pointer và binding consistency; rehearsal legacy compatibility. Gỡ gate CLI chỉ sau acceptance publish → hostname bytes đúng và rollback/renew failure giữ route cũ. |

### PH-07 — Renewal và AppForge backup chưa có implementation effect

| Trường | Nội dung |
| --- | --- |
| ID | PH-07 |
| Mức độ | **High** |
| Thành phần | Bucket, Sites, AppForge renewable storage |
| File | `packages/worker/src/modules/products/router.ts:249`; `packages/worker/src/modules/products/domain.ts:877`, `:321` |
| Function | `unavailableStorageCommand`, `verifyGeneration` |
| Bằng chứng | Cả Bucket/Site renew và Forge backup gọi cùng handler: thiếu policy trả `POLICY_UNCONFIGURED`, có policy vẫn luôn throw `DEPENDENCY_UNAVAILABLE`. Không tạo renewal generation hay backup upload. Due timestamps chỉ được set sau readback. |
| Tác động | Chưa có vòng 56 ngày, scheduler renewal hay metadata backup thực qua Irys. Test “failed renewal preserves active bytes” chủ yếu chứng minh error path không đổi pointer, không chứng minh renewal saga. |
| Khuyến nghị | Implement bounded prepare/write/receipt/readback/freeze/CAS renewal pipeline, due index consumer và failed-generation history; AppForge backup phải ghi rõ metadata/manifests/references scope. Không đổi active generation trước complete verification. |

### PH-08 — Readback time đang làm mốc ngày 52/56 dù không biết tuổi upload

| Trường | Nội dung |
| --- | --- |
| ID | PH-08 |
| Mức độ | **Medium** |
| Thành phần | Storage generation policy/evidence |
| File | `packages/worker/src/modules/products/readback.ts:160`; `packages/worker/src/modules/products/domain.ts:225`, `:321`; `packages/worker/migrations/0002_products.sql:16` |
| Function | `createGeneration`, `verifyGeneration` |
| Bằng chứng | User đăng ký locator có sẵn; verifier đánh dấu `gateway-content-readback`, `receipt_verification=not-performed`, `checked_at=now`. Sau đó gán `prepare_due_at=verifiedAt+52 ngày`, `cycle_due_at=verifiedAt+56 ngày`. Không có upload/retention-start observation ràng buộc các mốc đó. |
| Tác động | Object cũ sắp hết retention vẫn nhận target schedule trông như còn 56 ngày. Chưa phải tuyên bố SLA trong code, nhưng lịch renewal có thể quá muộn nếu sau này consumer dùng nguyên mốc này. |
| Khuyến nghị | Tách availability verification khỏi publication/retention-age evidence; unknown-age content phải có risk state và conservative bounded preparation. Chỉ generation mới có bằng chứng fresh publication mới đặt cycle tương ứng; readback không reset lifetime. |

### PH-09 — Akash lifecycle chưa có signer/transaction/provider executor

| Trường | Nội dung |
| --- | --- |
| ID | PH-09 |
| Mức độ | **High** |
| Thành phần | Akash adapter, Fullstack |
| File | `packages/akash-adapter/src/service.mjs:178`; `packages/akash-adapter/src/sdk.mjs:20`, `:36`; `packages/worker/src/modules/products/runtime.ts:7`; `packages/worker/src/modules/products/domain.ts:509` |
| Function | `createAdapter`, `createSdkReader`, `admission` |
| Bằng chứng | Non-query commands luôn ghi `blocked` và trả 503. SDK chỉ khởi tạo query graph, latest block + deployment lookup. Runtime ProductPorts chỉ có optional storage readback, không admitPreview. Không có sequence lane, signing, broadcast, bid acceptance, manifest submission hoặc close executor. |
| Tác động | Không triển khai workload, update hay stop thật; cấu hình credentials không tự tạo phần code còn thiếu. Deployment found chỉ là read observation, không chứng minh transaction của Permahub thành công. |
| Khuyến nghị | Hoàn thành independent policy signer + durable fenced sequence/tx journal, effect executor, owned lease/provider transport, confirmation và ambiguous-outcome reconciliation trong Sandbox đã phê duyệt. Kiểm thử stop/cleanup trước cấp create/spend. |

### PH-10 — Background responsibility chưa được vận hành thành consumer hoàn chỉnh

| Trường | Nội dung |
| --- | --- |
| ID | PH-10 |
| Mức độ | **High** |
| Thành phần | Outbox, build dispatch, observation, expiry/settlement |
| File | `packages/worker/src/index.ts:135`; `packages/worker/src/modules/control-plane/delivery.ts:30`; `packages/worker/src/modules/builds/delivery.ts:261`; `packages/worker/src/modules/products/reconciliation.ts:112`, `:283`; `packages/worker/wrangler.jsonc:1` |
| Function | `scheduled`, `claimOutbox`, `dispatchBuildEvent`, `recordTrustedWorkloadObservation`, `expireProductWorkloads` |
| Bằng chứng | Có exported helpers, nhưng entrypoint scheduler chỉ gọi expiry metadata; không có dispatch loop/queue consumer, adapter ingestion wiring, renewal consumer hoặc settlement execution. Config không khai báo cron. Expiry sinh stop outbox/reconcile row, giữ observed state và reservations. |
| Tác động | Accepted commands có thể chờ vô hạn nếu pipeline được bật mà không có operator consumer; stop intent/expiry không chấm dứt compute hay chi tiêu. `manual_attention` hiện cần operator thực và safety polling, không tự giải quyết liability. |
| Khuyến nghị | Operate bounded pollers/consumers với lease/inbox/fencing, freshness/backoff/deadline, alerts, retry/DLQ/manual runbook và separate cleanup capability. Gắn stop/confirmation/settlement; không free reservation khi timeout. Cần restart/orphan acceptance trước live. |

### PH-11 — Builder và trusted publisher hiện là contract/client, không phải dịch vụ thực thi

| Trường | Nội dung |
| --- | --- |
| ID | PH-11 |
| Mức độ | **High** |
| Thành phần | Source/build/registry |
| File | `packages/builds/src/client.ts:68`, `:77`; `packages/builds/src/publisher.ts:4`, `:57`; `packages/worker/src/modules/builds/ports.ts:17`; `packages/worker/src/modules/builds/router.ts:207`; `packages/worker/src/index.ts:90` |
| Function | `createBuildClient`, `PublisherPort`, `BuildPipeline`, `buildsRouter` |
| Bằng chứng | Builder client yêu cầu external HTTPS service và `isolation_review_ref`. Publisher file có schema/validator/interface, không implementation push OCI hay sandbox supervisor. Worker mount default router với ports rỗng. Không có VM/microVM job runner, scanner service, source staging service hoặc registry deployment được cấu hình trong entrypoint. |
| Tác động | Source registration/config thành công không đồng nghĩa build được. Không có bằng chứng enforce CPU/PID/egress/secret isolation trên máy builder thật. Đây vừa là dependency hạ tầng vừa là phần code dịch vụ còn thiếu. |
| Khuyến nghị | Implement/deploy runner mạnh theo kiến trúc, trusted source resolver, publisher và real registry; review isolation thực, không chấp nhận một string review-ref làm proof. Provider pull-by-digest và retention cần acceptance riêng. |

### PH-12 — Artifact readiness chưa nối với service/Site release; static build output chưa có pipeline tương ứng

| Trường | Nội dung |
| --- | --- |
| ID | PH-12 |
| Mức độ | **High** |
| Thành phần | Build → products integration |
| File | `packages/builds/src/provenance.ts:384`; `packages/worker/src/modules/products/contracts.ts:71`, `:86`; `packages/worker/src/modules/products/domain.ts:370`, `:486`; `packages/worker/migrations/0002_products.sql:54` |
| Function | `verifyCompletedBuild`, `createServiceRelease`, `createSiteRelease` |
| Bằng chứng | Verified build trả OCI image/provenance; service release chỉ nhận label/image/spec và lưu declared digest, không `build_id`/artifact provenance association. Site release nhận generation ID, không build output. Build acceptance có project kinds sites/fullstack nhưng completed-output verifier chỉ OCI; chưa có static output → native publisher → complete site generation flow. |
| Tác động | Chuỗi source→build→AppForge/Site/Fullstack còn phải nối thủ công hoặc chưa thể đi tiếp; digest khai báo có thể được ghi mà image chưa tồn tại. Không thấy bypass deployment hiện tại vì admission defaults blocked. |
| Khuyến nghị | Typed verified-artifact records và explicit release-from-artifact association, bind tenant/source/config/build/digest/provenance. Thêm static-output publisher contract riêng; activation là command rõ ràng theo desired generation, không tự deploy một stale completion. Giữ prebuilt additive path với độc lập provenance/pull admission. |

### PH-13 — Tên repository v2 không tương thích Git transport thật

| Trường | Nội dung |
| --- | --- |
| ID | PH-13 |
| Mức độ | **Medium** |
| Thành phần | Bucket repo API/Dashboard/Rust |
| File | `packages/worker/src/modules/products/contracts.ts:51`; `apps/web/src/components/ProductWorkspace.astro:15`; `packages/git-helper/src/main.rs:44`; `packages/shared/src/index.ts:9`; `packages/worker/src/index.ts:94`; `packages/worker/src/modules/products/domain.ts:208` |
| Function | `createRepository`, `Remote::parse`, `repo`, `createRepo` |
| Bằng chứng | API/UI cho uppercase, dấu chấm/underscore và dài tới 100. Rust/Worker legacy remote chỉ cho lowercase DNS label <=63. `createRepo` chỉ insert metadata, không tạo ref/default HEAD trong Repo DO. |
| Tác động | Tên như `My_Repo` có thể tạo thành công nhưng helper/refs API từ chối remote. Default branch và visibility vẫn là intent, không transport setting thực. |
| Khuyến nghị | Dùng canonical schema chung theo transport hiện tại hoặc implement versioned opaque repo-ID routing; regression API→generated remote→helper parse→read/write. Gắn hoặc ghi rõ default HEAD chưa applied. |

### PH-14 — Idempotent replay của build có thể trả status cũ

| Trường | Nội dung |
| --- | --- |
| ID | PH-14 |
| Mức độ | **Medium** |
| Thành phần | Command engine, builds operation reporting |
| File | `packages/worker/src/modules/control-plane/commands.ts:152`, `:173`; `packages/worker/src/modules/builds/delivery.ts:156`, `:207`; `packages/worker/src/modules/control-plane/router.ts:124` |
| Function | `existingCommand`, `replayCommand`, build result persistence |
| Bằng chứng | Initial result JSON chứa `status=accepted`. Build observation update `commands.status,error_code`, cancellation update status, nhưng không update `commands.result`. Replay trả nguyên JSON result đã lưu. Query operations trả cả status mới và result cũ. |
| Tác động | Sau completion/failure/cancel, semantic retry có thể tiếp tục trả accepted; hai trường trong history mâu thuẫn. Không tạo duplicate effect, nhưng làm client recovery khó xác định trạng thái cuối. |
| Khuyến nghị | Giữ original acceptance receipt dưới tên rõ, hoặc đồng bộ canonical command result atomically theo state transition; replay trả stable IDs và current operation status. Test accepted→ready/failed/cancel→fresh-nonce replay. |

### PH-15 — Private Git là metadata intent, chưa có enforcement transport

| Trường | Nội dung |
| --- | --- |
| ID | PH-15 |
| Mức độ | **Medium** |
| Thành phần | Bucket visibility/authorization |
| File | `packages/worker/src/modules/products/router.ts:35`; `packages/worker/src/index.ts:96`, `:109`; `apps/web/src/components/ProductWorkspace.astro:15` |
| Function | Repository query, public v1 reads |
| Bằng chứng | Query trả `visibility_enforcement=metadata-only`; v1 refs/object endpoints public, không kiểm visibility/membership. UI hiện đã cảnh báo. |
| Tác động | Chọn Private không bảo vệ refs/bytes trên legacy transport; public storage write không thể biến thành private chỉ bằng DB flag. Không phải bug mới làm rò dữ liệu private đã được enforce, nhưng là blocker nếu quảng bá private repositories. |
| Khuyến nghị | Giữ cảnh báo và server contract rõ; không claim privacy. Nếu private transport thuộc capability được duyệt, thiết kế ACL/read locator exposure tương thích public legacy; không tự đổi permanence/privacy semantics. |

### PH-16 — Legacy ref commit và projections không có durable recovery receipt

| Trường | Nội dung |
| --- | --- |
| ID | PH-16 |
| Mức độ | **Medium** |
| Thành phần | Git distributed consistency |
| File | `packages/worker/src/index.ts:101`; `packages/worker/src/coordinators.ts:147`, `:246`, `:249`, `:258`; `packages/worker/src/core.ts:3` |
| Function | Legacy authorize/RepoCoordinator update, `DurableKV.put` |
| Bằng chứng | Nonce được consume tại catalog trước update Repo DO. Ref transaction commit trước KV put và catalog repo-record. Failure sau commit được catch thành error; pacing KV không phải durable outbox/receipt. D1 current authorization check trước DO transaction là remote read, không atomic với revocation D1. |
| Tác động | Client nhận failure dù ref đã đổi; retry cùng nonce bị replay, nonce mới có thể CAS conflict; projection/list/preview stale. Có residual race in-flight v1 revoke→DO commit, không chứng minh một distributed revocation transaction. |
| Khuyến nghị | Owner/operation-keyed command receipt + DO-local projection outbox; report committed/projection-pending và query authoritative refs. Migration v2 alias writes phải có idempotency/fencing, không mô tả cross-DO/D1 như atomic. |

### PH-17 — Temporary authorization rows và metadata chưa có retention/abuse budgets đầy đủ

| Trường | Nội dung |
| --- | --- |
| ID | PH-17 |
| Mức độ | **Medium** |
| Thành phần | Control-plane DB/availability |
| File | `packages/worker/src/modules/control-plane/commands.ts:133`, `:167`, `:264`; `packages/worker/migrations/0001_control_plane.sql:24`, `:35`; `packages/worker/src/modules/control-plane/identity.ts:56`; `packages/worker/src/index.ts:26` |
| Function | Nonce admission/private queries, workspace creation |
| Bằng chứng | Mỗi query/replay thêm nonce và guard UUID. Có nonce expiry index nhưng không tìm thấy consumer xóa nonce hết hạn/temporary guards trong source đã kiểm. Request body limit tồn tại; không thấy application rate limiter hoặc account/project/release-count policy guard trên metadata creations. Audit/idempotency retention cần được giữ riêng. |
| Tác động | Authorized high-frequency queries/metadata creation làm tăng DB liên tục; public claim không có application abuse throttle thấy trong repo. WAF/rate limit ngoài repo chưa được xác minh. Không kết luận có anonymous exploit đánh sập đang xảy ra. |
| Khuyến nghị | Bounded scheduled pruning cho expired nonce/ephemeral guards; giữ command tombstones/audit đúng policy. Thêm technical rate/record budgets và versioned commercial count limits khi phê duyệt. Đo load/rows scanned, không suy quota từ 1 MB body cap. |

### PH-18 — Build log redaction chưa được enforce trong pipeline hiện có

| Trường | Nội dung |
| --- | --- |
| ID | PH-18 |
| Mức độ | **Medium** |
| Thành phần | Build logs, Dashboard |
| File | `packages/builds/src/client.ts:323`, `:340`; `packages/worker/src/modules/builds/router.ts:191`; `apps/web/src/scripts/builds.ts:116` |
| Function | `readBuildLog`, signed logs query/render |
| Bằng chứng | Client kiểm scope/digest/order/bytes rồi giữ nguyên text; comment giao redaction cho UI. Router relay page, Dashboard hiển thị text. Không tìm thấy redactor thực trong đường này. Private ACL và post-read revocation check có thật. |
| Tác động | Khi có builder thật, log từ user/dependency có thể mang credentials và được relay nguyên văn; textContent chỉ chống HTML injection, không lọc secret. Chưa có bằng chứng secret thật đã lộ. |
| Khuyến nghị | Redact tại supervisor/ingestion trước lưu, giữ provenance digest của sanitized stream; defense in depth ở display/export; rate/retention và disclosure rõ. Không dùng khóa thật trong test/screenshot. |

### PH-19 — Gate kiểm thử không đủ để chứng nhận production/security toàn hệ thống

| Trường | Nội dung |
| --- | --- |
| ID | PH-19 |
| Mức độ | **Medium** |
| Thành phần | CI, quality/security verification |
| File | `biome.json:3`, `:33`; `.github/workflows/validate.yml:1`; `packages/akash-adapter/package.json:26`; `apps/web/playwright.config.ts:9`, `:20`; `IMPLEMENTATION-STATUS.md:42` |
| Function | Lint/format, adapter typecheck, validation workflow, browser fixture setup |
| Bằng chứng | Biome có incremental includes và preset none với một nhóm nhỏ rules; không lint toàn bộ legacy/shared/Rust/Astro/CSS. Adapter typecheck kiểm declaration, runtime JS chủ yếu syntax + tests. CI chưa có remote result được kiểm chứng. Browser persistent-state/output path cố định, không fresh mkdtemp per run; chỉ Chromium. |
| Tác động | “Lint/typecheck/tests passed” không chứng minh source security/clean isolation của toàn repo, provider live, build sandbox hay visual/accessibility matrix. Fixed e2e paths giảm repeatability giữa run/concurrent session. |
| Khuyến nghị | Giữ tests có giá trị; thêm targeted acceptance cho các gap này và isolated fresh browser state; CI thực trên commit reviewed; evidence artifact gắn revision. Mở rộng lint/static analysis theo risk, không diễn giải narrow gate như full audit. |

### PH-20 — Repeated chunk và verified upload replay bị journal chặn như unknown

| Trường | Nội dung |
| --- | --- |
| ID | PH-20 |
| Mức độ | **High** |
| Thành phần | Native uploader journal, Git chunk uploads |
| File | `packages/cli/src/upload.ts:46`; `packages/providers/src/uploader.ts:119`, `:142`, `:182`; `packages/git-helper/src/main.rs:365`, `:533` |
| Function | `storageUpload`, `FileWriteJournal.claim/complete`, `Api::upload_object`, `push` |
| Bằng chứng | Operation ID được suy từ digest + tags. Rust upload mọi chunk của cùng object với cùng tags, không chunk index; hai full-size chunks giống bytes tạo cùng operation ID. `claim` gặp matching prepared record luôn throw OUTCOME_UNKNOWN, không đọc verified record dù `complete` đã lưu thành công. Upload xảy ra trước batch registration. |
| Tác động | Một Git object chứa hai chunk 90.000 byte giống nhau có thể thất bại ở chunk thứ hai. Push bị gián đoạn sau upload/trước registration cũng không thể dùng lại verified upload bằng retry bình thường. Đây là lỗi logic xác định qua source, chưa chạy reproduction/provider. |
| Khuyến nghị | Matching completed operation trả verified result sau kiểm tra integrity/freshness phù hợp; uncertain operation reconcile exact transaction ID. Deduplicate chunks trong một job; đừng đổi operation ID để né unknown guard. Test repeated chunks và crash-before-registration bằng fixture. |

### PH-21 — Inbox được ghi quá sớm có thể làm mất build submit chưa từng được thử

| Trường | Nội dung |
| --- | --- |
| ID | PH-21 |
| Mức độ | **High**, thuộc exported integration path chưa được nối runtime mặc định |
| Thành phần | Build dispatch/crash recovery |
| File | `packages/worker/src/modules/builds/delivery.ts:287`, `:295`, `:297`, `:306`, `:327`; `packages/worker/src/modules/control-plane/delivery.ts:63` |
| Function | `dispatchBuildEvent`, `admitInbox`, `reconcileBuild` |
| Bằng chứng | Inbox/pending step persist trước authorization/policy/source revalidation. Nếu source verifier throw hoặc crash tại đây, chưa có `client.submit`. Redelivery thấy duplicate luôn `getStatus`; reconcile cũng chỉ query/cancel. Không có phase phân biệt “chưa thử submit” với “có thể đã submit”. |
| Tác động | Job đã accepted/reserved có thể chỉ query một job chưa tồn tại mãi, dù verifier đã hồi phục. Ngăn duplicate effects là đúng, nhưng chưa có recovery cho pre-effect failure. |
| Khuyến nghị | Persist phased dispatch state, fencing trước effect và builder-side durable job-key idempotency; cho recovery pre-effect validation, chỉ resubmit khi protocol có authoritative absence/idempotency bảo đảm. Thêm crash injection ngay sau inbox và ngay trước/sau submit. |

### PH-22 — Build cancel có thể accepted vĩnh viễn khi job kết thúc failed/expired

| Trường | Nội dung |
| --- | --- |
| ID | PH-22 |
| Mức độ | **Medium** |
| Thành phần | Build cancellation lifecycle |
| File | `packages/worker/src/modules/builds/domain.ts:488`; `packages/worker/src/modules/builds/delivery.ts:164`, `:184`, `:203`, `:288`, `:334` |
| Function | `cancelBuild`, `persistResult`, `dispatchBuildEvent`, `reconcileBuild` |
| Bằng chứng | Cancel command accepted có pending step, không reconcile job riêng. Persistence chỉ hoàn tất cancel command khi external state là cancelled; failed/expired vẫn waiting_external. Cùng lúc terminal build hoàn tất original reconcile job; terminal dispatch/reconcile về sớm. |
| Tác động | User cancel rồi builder báo failed/expired: build terminal nhưng cancel operation còn accepted không có driver hoàn tất. Không được tự coi failure là proof process đã stopped nếu protocol chưa bảo đảm. |
| Khuyến nghị | Định nghĩa cancel outcome cho mọi confirmed terminal state, trả already-terminated/terminal failure rõ; nếu termination còn unknown, giữ cleanup job riêng. Test cancel racing failed/expired và restart. |

### PH-23 — Model renewal chưa tách logical release khỏi physical generation

| Trường | Nội dung |
| --- | --- |
| ID | PH-23 |
| Mức độ | **High**, kiến trúc lifecycle chưa hoàn tất |
| Thành phần | Site renewal, AppForge release backup |
| File | `packages/worker/migrations/0002_products.sql:37`, `:83`, `:101`, `:104`; `packages/worker/src/modules/products/domain.ts:398`, `:225`; `packages/worker/src/modules/products/router.ts:73` |
| Function | Site release schema, `activateSite`, App generation creation |
| Bằng chứng | Immutable Site release trỏ thẳng `generation_id`; activation luôn lấy generation đó, không có release-scoped active physical generation indirection. `product_active_generations` có nhưng implemented activation handler chỉ cho Bucket. Forge generations thuộc App, không có backup record bind immutable release→metadata/manifest digests→generation/scope. |
| Tác động | Chỉ viết publisher chưa đủ: muốn renew bytes của một Site release phải đổi immutable release hoặc tạo logical release mới, trái yêu cầu tách renewal khỏi release history. Verified App-level generation không chứng minh backup một Forge release cụ thể. Basic ownership guards hiện có; đây không phải cross-tenant substitution finding. |
| Khuyến nghị | Thêm release-scoped verified active-generation pointer cho Site; explicit Forge backup records bind release/digests/generation/scope/partial results. Rehearse renewal giữ release identity, channel/binding và deployment link bất biến. |

### PH-24 — Feedback command cũ có thể xuất hiện sau khi đổi workspace/project

| Trường | Nội dung |
| --- | --- |
| ID | PH-24 |
| Mức độ | **Medium** |
| Thành phần | Dashboard asynchronous scope handling |
| File | `apps/web/src/scripts/products.ts:411`, `:429`; `apps/web/src/scripts/builds.ts:174`; `apps/web/src/scripts/workspace.ts:76` |
| Function | Product/build form submit continuation, resource selection history |
| Bằng chứng | Sau command có generation check, rồi await refresh/load, sau đó ghi success feedback không check scope lại. User có thể đổi scope trong refresh. Resource-history catch cũng ghi feedback không kiểm selection/turn hiện tại. |
| Tác động | Operation/resource message thuộc workspace trước có thể hiển thị trong context mới. Không có bằng chứng cross-tenant write hoặc backend authorization bypass; đây là UI evidence/context race. |
| Khuyến nghị | Capture originating client/workspace/project/resource token, revalidate sau mỗi await và trong catch; phân biệt internal refresh với user scope switch. Browser delayed-response tests cho switch-during-refresh/disconnect/resource abort. |

### PH-25 — Dashboard mất retry identity của command unknown sau disconnect/reload

| Trường | Nội dung |
| --- | --- |
| ID | PH-25 |
| Mức độ | **Medium**, cần sửa trước bật irreversible effects |
| Thành phần | Dashboard idempotency/recovery |
| File | `apps/web/src/scripts/workspace.ts:105`, `:254` |
| Function | `disconnect`, `workspaceCommand` |
| Bằng chứng | Command map giữ idempotency key sau transport error trong page memory, nhưng disconnect clear map; reload cũng mất. Gửi lại form sau reconnect tạo UUID mới. |
| Tác động | Future effect paths có nguy cơ user vô tình tạo intent mới thay retry intent unknown cũ. Runtime hiện blocked nên không khẳng định đã có duplicate provider effect. |
| Khuyến nghị | Explicit uncertain-operation recovery/history lookup; cho giữ/export non-secret command identity và payload hash, không persist private key/secrets. Không tự biến uncertain request thành new intent sau reconnect. |

### PH-26 — Legacy client transport follow redirects và buffer response không giới hạn bytes

| Trường | Nội dung |
| --- | --- |
| ID | PH-26 |
| Mức độ | **Medium** |
| Thành phần | CLI/browser legacy mutations |
| File | `packages/cli/src/index.ts:28`; `apps/web/src/scripts/legacy-api.ts:53`; `apps/web/src/scripts/app.ts:235` |
| Function | CLI `mutate`, browser `legacyRequest`/`mutate` |
| Bằng chứng | Fetch không reject redirects, đọc toàn error text rồi mới slice hoặc parse toàn JSON. Có timeout 120 giây nhưng không response-byte cap. V2 transport đã có origin validation, redirect error và bounded reads để tham chiếu. |
| Tác động | Configured API lỗi/compromised có thể gây memory pressure; 307/308 có thể forward signed body đến origin khác. Signed body là signature/metadata, không private seed; không khẳng định key theft. Raw error text có thể hiển thị nhưng chưa có chứng cứ chứa secret thật. |
| Khuyến nghị | Reject redirect, validate API origin, stream bounded success/error body, structured sanitized errors/request IDs. Test oversized/redirect/error fixture; không dùng credential thật. |

## Phần 3 — Đánh giá từng domain và client

### 3.1 Thang trạng thái

- **Đã triển khai và có bằng chứng xác minh:** logic source/SQL được kiểm tra trực tiếp; cột bằng chứng ghi rõ đó có phải runtime thật hay chỉ inspection. Trong audit này không có provider live xác minh mới.
- **Đã triển khai nhưng chỉ kiểm thử bằng fixture:** code và test fixture tồn tại; kết quả pass lịch sử không được chạy lại.
- **Triển khai một phần:** thiếu một hoặc nhiều mắt xích cần cho workflow người dùng.
- **Chưa triển khai:** không có implementation effect trong code đã kiểm tra; interface/comment không được tính là service.
- **Đang bị dependency hạ tầng bên ngoài chặn:** code tương ứng còn cần endpoint/credentials/policy/provider/service thật. Có thể đồng thời có phần code chưa triển khai; ghi tách hàng để không đổ mọi thiếu sót cho “cần cấu hình”.

### 3.2 Bucket và Git Repository

| Năng lực | Trạng thái | Bằng chứng và giới hạn |
| --- | --- | --- |
| API metadata/create/query | Đã triển khai và có bằng chứng xác minh bằng inspection; runtime chỉ có fixture evidence | `products/router.ts:220`, `domain.ts:173`, `:208`; D1 `0002_products.sql:2`, `:9`; account/project-kind guard, CAS, audit/outbox qua command engine. |
| Ownership/private queries | Đã triển khai nhưng chỉ kiểm thử bằng fixture | Account scope trong SQL; `executePrivateQuery` guard + nonce cùng batch. Public legacy reads vẫn chủ đích public. |
| Generic object upload/export UX | Triển khai một phần | Dashboard đăng ký reference JSON, không file-byte upload/export workflow; native local uploader không phải account-authorized Bucket upload API. |
| Native generation register/verify/activate | Đã triển khai nhưng chỉ kiểm thử bằng fixture | Immutable contents + SHA-256 list, complete readback, active-pointer CAS và evidence. Locator provenance/retention chưa xác minh; writer chưa gắn generation/accounting. |
| Git object read/clone/ref CAS | Đã triển khai nhưng chỉ kiểm thử local/fixture theo bằng chứng hiện có | SHA-1 Git semantics được giữ; hash verify, tree/commit/ref checks trong Worker/Rust. Không xác minh gateway production trong audit. |
| Native Git new writes | Triển khai một phần, dependency chặn mặc định | Có bridge SDK + v1 registration, nhưng không gate generation integration như status tuyên bố (PH-01). |
| Repository name/default branch/visibility | Triển khai một phần | Metadata không đồng nghĩa Repo DO provisioning/private transport; grammar mismatch PH-13, privacy PH-15. |
| Renewal, export completeness, automated recovery | Chưa triển khai end-to-end | Renew handler unavailable; không có archival generation export/missing-object report đầy đủ thấy trong luồng client. |
| Usage/retry/audit | Triển khai một phần | V2 metadata có audit/idempotency; native Git không qua reservation ledger; legacy post-commit projections PH-16. |

### 3.3 Static Site Deployment

| Năng lực | Trạng thái | Bằng chứng và giới hạn |
| --- | --- | --- |
| Site/generation/release/channel/history | Đã triển khai nhưng chỉ kiểm thử bằng fixture | `domain.ts:225`, `:370`, `:398`; immutable releases và branch activation history. |
| Complete-asset verification/rollback CAS | Đã triển khai nhưng chỉ kiểm thử bằng fixture | Verifier đọc lại mọi declared asset, hash/size; Site generation đòi index.html; rollback phải từng active trên branch. Lưu evidence cùng batch; không verify receipt. |
| Hostname serving/binding | Triển khai một phần | Legacy namespace/routing tồn tại và giữ system-owner protections; v2 channel không nối serving, không có external DNS ownership/TLS automation mới. |
| Local-output CLI publication | Bị chặn rõ bởi code | `upload.ts:39` throw trước upload, test kiểm no network; đây là regression có chủ đích để fail closed, chưa phải workflow hoàn thiện. |
| Source-to-static build | Chưa triển khai end-to-end | Source/config/build metadata và shared client có; output verifier/publisher hiện OCI, chưa static asset publication/generation connection. |
| Renewal | Chưa triển khai | Handler unavailable, day-52/56 metadata không có consumer/effect. |
| Legacy deploy/rollback | Đã triển khai nhưng chỉ có kiểm thử fixture/historical local claims | V1 kiểm structure manifest, không hash mọi asset trước activation. Dashboard cảnh báo v1 rollback giới hạn. Không dùng v1 làm lối tránh native gate. |

### 3.4 Fullstack Deployment

| Năng lực | Trạng thái | Bằng chứng và giới hạn |
| --- | --- | --- |
| Service/spec/release persistence | Đã triển khai và có bằng chứng inspection; runtime fixture | Digest-pinned image syntax và typed resource spec; chỉ là declarations, chưa image existence/provenance. |
| Stopped workload metadata | Đã triển khai nhưng chỉ kiểm thử bằng fixture | `createWorkload(run=false)` lưu desired stopped và unknown observations; 201 chỉ xác nhận metadata. |
| Preview/update/renew admission | Triển khai một phần | Trusted port yêu cầu policy guards, evidence và finite reservations; runtime thiếu port, trả policy/dependency error. Update giữ expiry; renew explicit và cùng release, không automatic redeploy. |
| Transaction create/update/stop | Chưa triển khai | Adapter luôn blocked; không signer/sequence/tx executor/confirmation. Không có workload thật được chứng minh. |
| Chain observation | Đã triển khai nhưng chỉ kiểm thử bằng fixture, gồm loopback SDK transport | Chain identity preflight + owner/dseq lookup. Lease/provider/app health đều unknown. |
| Runtime logs/secrets/ingress | Chưa triển khai đầy đủ | Không provider runtime-log transport; không runtime-secret upload/rollout API/secret manager integration; không dynamic ingress. Không coi static routing là Fullstack proxy. |
| Expiry/cleanup/liability | Triển khai một phần | Desired stopped + stop event có; thực thi close/confirmation/provider credential cleanup/settlement chưa có. Reservations không được refund khi unknown là điểm đúng. |
| Build→release association | Triển khai một phần | Verified OCI path chưa gắn build_id vào service release; không có source-to-running workflow. |

### 3.5 AppForge

| Năng lực | Trạng thái | Bằng chứng và giới hạn |
| --- | --- | --- |
| Project/app, draft CAS, immutable release | Đã triển khai và có bằng chứng inspection; runtime fixture/local reported | Metadata/manifest frozen trong D1, unique labels, immutable triggers. Không chỉ UI mock. |
| Typed artifact references | Đã triển khai nhưng chỉ kiểm thử bằng fixture | OCI digest matching; archive/source/document explicit Irys Devnet reference; unknown bytes/media fields bị reject. Free không independent binary/media surface. |
| Manifest validity vs bytes verification | Được tách trong model; verifier live chưa cấu hình | Release query `manifest_state=structure-valid`; `verifyForge` cần trusted port, runtime không có. Digest do user khai báo chưa là proven bytes. |
| Backup Irys/restore/renewal history | Chưa triển khai end-to-end | Backup always unavailable sau policy check; không có scoped metadata/manifest publication/backup execution hay restore workflow đầy đủ. |
| Exact release→OCI→Fullstack linkage | Đã triển khai nhưng chỉ kiểm thử bằng fixture | `deployForgePreview` chọn đúng artifact path/digest và transaction tạo service release/workload/link; verify + admission live đều unavailable. |
| Referenced binary retention | Đang bị dependency hạ tầng bên ngoài chặn và thiếu integration | OCI registry retention/pull pin là độc lập; lưu manifest qua Irys không lưu image layers. Không có binary backup complete được chứng minh. |

### 3.6 Dashboard và CLI

Dashboard dùng Astro/TypeScript, bốn destinations trong một shell; tokens được import từ global CSS, không có framework rewrite. Claim/connect thực sự ký API, account/workspace/project selection có abort/generation guards; additional/rotated key có thể nhập account/key ID rõ ràng. Owner explorer vẫn là public scope, không được coi là quyền workspace. `workspace.ts:137`, `:146`, `:168`; `products.ts:70`, `:96`, `:105`.

| Workflow | Đã nối API | Phần còn thiếu/giới hạn |
| --- | --- | --- |
| Claim/connect/workspace/project | Có, signed v2 | Không recovery UI/API; owner-only, chưa RBAC đa vai trò. |
| Bucket | Create repo/generation/verify/activate/renew forms và histories | Không upload/export file workflow hoàn chỉnh; repo private chỉ intent; tên chưa tương thích transport. |
| Static Site | Register references/release/activate/rollback/renew | Không publish mới tới hostname; binding settings vẫn legacy context. |
| Fullstack | Create service/release/workload/Preview/update/renew/stop | Không provider execution/logs/secrets; state desired/observed được phân biệt. |
| AppForge | Draft/release/verify/backup/deploy-link forms | Verify/backup/live link bị chặn; reference JSON vẫn phải cung cấp thủ công. |
| Usage/Activity/Operations | Có private paginated queries | Có meter/unit/window/reserved; không pretend no meter là zero usage. Operation replay status PH-14; no live provider costing. |
| Source/build | Có source/config/build/history/log query/cancel | Source registration unverified; thiếu staging upload/builder pipeline; build ready không activate/deploy. |
| Key import | V1 + encrypted v2 decrypt local, AES-GCM/scrypt matching CLI | Chỉ giữ in-memory; JS strings/CryptoKey extraction dùng cho compatibility không bảo đảm memory zeroization hoàn toàn. Không thấy gửi seed/passphrase ra API trong đường đã kiểm. |
| CLI | Explicit route map v2, no mutation auto-retry, redirect error, bounded response | Init cần env passphrase, không tự prompt trong code; key migration no overwrite; chưa CLI key add/rotate/revoke workflow; Git helper vẫn v1 owner issue sau rotation. |

Không thấy nút product quan trọng nào chỉ làm “thành công” bằng cách đổi local state mà không request API. Theme/navigation là local UI state hợp lý. `products.ts` và `builds.ts` submit qua `workspaceCommand`; success copy phân biệt metadata/accepted. Những workflow thiếu backend ở đây chủ yếu trả blocker rõ, thay vì fake provider success. Điều đó tốt về honesty nhưng không làm các workflow trở thành đã hoàn thành.

Design gap còn lại: route grammar hiện chủ yếu destination-level, không resource/workspace permalink theo toàn bộ `design.md:6`; forms dùng raw IDs/JSON và manual version numbers thay vì guided artifact/source workflow; không có runtime log viewer/secret controls/backup recovery operational UI. Browser accessibility/reflow matrix đầy đủ chưa được audit trực tiếp. Đây là hoàn thiện theo thiết kế được duyệt, không đề xuất đổi product scope.

## Phần 4 — Đánh giá sự cố bảo mật và mất dữ liệu

### 4.1 Những gì có thể chứng minh độc lập

1. `git show HEAD:packages/cli/src/keys.ts` cho thấy baseline `keyDirectory = () => join(homedir(), '.permahub')`. `homedir` được import từ `node:os`; không có biến module-level `const HOME=homedir()` trong file đó. Vì vậy không thể quy hết cache cho module ứng dụng này.
2. Bản working tree hiện tại `keys.ts:15` ưu tiên `process.env.HOME || homedir()` mỗi lần gọi. Fallback runtime vẫn có thể dùng runtime-cached homedir nếu HOME rỗng/unset; code không hứa runtime cache đã biến mất.
3. `keys.test.ts` import keys ở đầu file rồi `beforeEach` thay HOME. Đây là thứ tự nguy hiểm đối với runtime/library cache nếu không có subprocess pre-import isolation. Test hiện đã assertion đường dẫn trước init và cleanup.
4. Test symlink/permissions hiện vẫn có recursive delete, nhưng target là `join(home,'.permahub')` với fixture prefix và equality check trước delete (`:166–172`). Teardown xóa generated home, không gọi `rm(keyDirectory())` sau khi restore HOME.
5. Root runner tạo fresh HOME trước child import; generated root realpath check trước rm. CLI lifecycle cũng persist local D1 vào generated fixture và cleanup có guard. Đây là containment có thể xác minh từ mã.

### 4.2 Những gì chỉ được báo cáo hoặc chưa xác minh

| Vấn đề | Trạng thái bằng chứng |
| --- | --- |
| Delegated agent đã xóa real directory | Có biên bản hiện diện và status nhất quán; audit không quan sát hành vi xảy ra, không đọc transcript gốc của agent. |
| Câu lệnh lỗi chính xác `rm(keyDirectory(), {recursive:true})` | Được biên bản mô tả. Bản unsafe intermediate test không có trong HEAD đã kiểm; không có command history/traces forensic để xác minh lại. |
| Bun cache HOME khiến `homedir()` không đổi | Giải thích hợp lý với call path và thứ tự imports; chưa tái hiện hoặc đọc đầy đủ runtime source để khẳng định thời điểm cache tại process bootstrap hay import/call đầu tiên. Không chạy PoC. |
| Thư mục hiện vắng mặt | Biên bản nói đã stat; audit không stat do lệnh cấm trực tiếp của Founder. |
| Nội dung/identity trước khi xóa | Chưa biết độc lập: không có inventory public-key fingerprints, file list/time chính xác hoặc backup inventory trước sự cố được kiểm. |
| Có backup/snapshot hay không | Search lịch sử có giới hạn được biên bản báo cáo; không phải bằng chứng “không có backup nào”. Audit không tìm lại. |
| Secret bị exfiltrate | Không có bằng chứng trong source/biên bản đã đọc. Deletion không tự đồng nghĩa key compromise. Không kết luận key an toàn tuyệt đối hoặc đã lộ. |

### 4.3 Mức độ nghiêm trọng và phạm vi

Đây là **incident mất dữ liệu High** theo thông tin hiện có, có thể làm mất authority không thể phục hồi nếu khóa là bản duy nhất và không có additional/recovery key. Không nâng thành khẳng định Critical có mất tiền hay compromise mọi account: audit chưa có bằng chứng về keys thực, funds, account binding hay transactions.

Phạm vi đã biết từ biên bản là thư mục khóa cục bộ bị xóa; tên tệp dự kiến trong ứng dụng là `key.json`, `upload-key.json`, cùng các encrypted copy nếu có. **Không khẳng định tất cả những tệp đó từng hiện diện.** Có thể ảnh hưởng API signing và upload authority tùy material thực tế; không có bằng chứng project code, database production hoặc provider resources bị xóa bởi sự cố này. Các tác động ngoài thư mục đó vẫn chưa được forensic xác lập.

Khả năng tái diễn cùng lỗi đã giảm: current HOME resolver và fixture target guards trực tiếp ngăn call path cũ. Khả năng incident cùng lớp vẫn còn vì test chạy với quyền OS của người vận hành, absolute paths/env credentials còn được kế thừa, không enforce sandbox chung và một số direct test entrypoint bỏ root runner. Không có lý do chạy lại test xóa để “chứng minh” trên host thật.

### 4.4 Key handling và authorization hiện tại

- CLI tạo hai Ed25519 identities độc lập; encrypted file v2 dùng AES-256-GCM, fixed scrypt N=32768/r=8/p=1, random salt/IV, AAD gồm public metadata/KDF header. File reads bounded, permissions 0600/directory 0700, symlink/O_NOFOLLOW checks; write temp exclusive + fsync + hard-link no-clobber. Migration tạo copy, giữ nguyên source; v1 plaintext compatibility không tự rewrite (`keys.ts:35`, `:137`, `:192`, `:223`, `:241`).
- Init xử lý ENOENT bằng generation mới nếu được gọi. Nó không phải recovery và không nên gọi trên real home sau incident để “sửa” authority. Audit không gọi init.
- Dashboard decrypt matching CLI format tại browser, clears password/derived/seed buffers; không persist key vào localStorage. Theme localStorage là tách biệt. In-memory hex string của seed vẫn tồn tại để signing, không có bảo đảm secure erasure trong JavaScript heap.
- Signed v2 strict path grammar từ chối percent/query/dot/duplicate/trailing path; signing domain tách v1, payload canonicalization và method/environment/actor được bind. Timestamp 300s past/30s future. Private queries cũng consume nonce, auth guard cùng D1 batch (`signing.ts:7`, `:31`, `:41`; `commands.ts:264`).
- Additional key cần current-owner signature + new-key possession. Key revoke/rotate tăng auth_version, revoke status và audit/outbox atomic; last owner không được revoke. Không có recovery enrollment thật. Queued build dispatch/ready có recheck current auth; actual independent signer-side authority validation chưa có vì signer chưa triển khai.
- V1 revoked additional key guard đã có direct registry lookup, khác defect cũ. Các test `legacy-authorization.test.ts:20` cover mutation routes trước network. Tuy vậy v1 thiếu distributed idempotency/atomic revocation và alias-write migration như PH-02/16.
- Error v2 chủ yếu sanitized request IDs, không log envelope/SQL/provider raw errors. Provider upload process cũng sanitizes unexpected errors. Legacy `coordinators.ts:8` trả `Error.message`, root `index.ts:28` có `console.error(e)`, CLI legacy `mutate` in response text tối đa 500 ký tự: hardening/error-contract gap, không có chứng cứ private key thật bị log. Không in hoặc đọc credential files để audit.

### 4.5 Phòng ngừa và recovery khuyến nghị — chưa thực hiện

Ưu tiên giữ forensic evidence trước mọi recovery có ghi đĩa; nếu cần đánh giá thiết bị/filesystem phải do administrator được Founder giao, trên snapshot/image phù hợp. Xác minh backup ngoài băng bằng public-key fingerprint rồi có kế hoạch restore riêng; không đưa key bytes vào báo cáo/chat/issue. Nếu tất cả authority đã mất mà chưa có recovery enrollment thì không tự tạo chữ ký thay thế. Chỉ quyết định rotate/revoke/custody sau xác minh authority và phạm vi compromise; deletion đơn thuần không đủ để tự thay identity.

Phòng ngừa kỹ thuật gồm fixture helper bắt buộc, root HOME trước imports, env allowlist, network deny, host home không mount, cleanup capability chỉ được cấp cho generated directory; regression Bun/Node home resolution trong subprocess sandbox không có real home; backup encrypted có owner/runbook và rehearsal recovery trên bản fixture. `scripts/install-local.sh:8` có writes vào `$HOME/.local/bin` và build/install, vì vậy không thuộc kiểm tra chỉ đọc và không được chạy trong audit.

## Phần 5 — Mức độ sẵn sàng hạ tầng

### 5.1 Irys: truy vết từng bước

| Bước | Implementation/bằng chứng | Phân loại |
| --- | --- | --- |
| Upload admission → bridge | `uploader.ts:25`, `:72`, `:153`: bounded protocol, operator private config, content digest, separate upload key, journal. Không account-scoped server upload capability. | Triển khai một phần; fixture; external config/policy chặn mặc định. |
| Native SDK | Imports `@irys/upload@0.0.15`, `upload-core@0.0.10`, `upload-solana@0.1.8`; exact pins trong manifest/bun.lock. `native-sdk.ts:26` thực sự dùng `Uploader(Solana)...devnet()`. | Có implementation; SDK constructor/receipt tests local được đọc, không chạy lại. |
| Signer | Seed/public pair kiểm tra và chuyển thành Solana 64-byte secret-key format; không nhận API identity từ request; không auto-fund. | Có code; key provision/custody/live signing chưa xác minh. |
| Signed upload + receipt | `storage.ts:165–193`: sign, actual quote cap/balance, durable prepared record trước upload; trusted receipt key + ID + SDK signature verification. | Fixture; không có provider receipt Devnet thật được kiểm. |
| Readback local writer | `readStorage` explicit native gateway, SHA-256/length/redirect limits. | Fixture; live gateway chưa kiểm. |
| Worker verification | `readback.ts` stream/hash mọi content, evidence scope đúng, receipt not-performed. | Fixture; có real hashing algorithm, không receipt/consensus. |
| Generation activation | `domain.ts:294`, `:336`, `:398`: guards/evidence/CAS; failed verification không active. | Fixture; chưa gắn fresh publication/retention/accounting. |
| Git registration | Worker accept explicit native backend/network; Rust retains bare ID + explicit metadata/chunks, verifies Git SHA-1. | Một phần; bypass containment theo PH-01. |
| Site integration/hostname | D1 Site channel + legacy separate serving. | Chưa hoàn tất. |
| Renewal 56 ngày | Timestamps sau verify, renew handler unavailable. | Chưa triển khai effect/scheduler. |
| Provider retention/consensus | Không code/bằng chứng quan sát provider retention guarantee hoặc storage consensus proof. | Chưa xác minh; không suy từ HTTP 200/receipt. |

`IMPLEMENTATION-STATUS.md` và providers README nói GET Devnet trả HTTP 403; đây là historical reported probe, audit không gọi lại. Không coi đó là bằng chứng Devnet toàn cầu down, cũng không coi fixture thành công là Devnet usable. Pin/integrity trong lockfile không chứng minh artifact đã chạy provider path thành công; không tái tải tarball hoặc supply-chain provenance verification trong audit này.

Bốn khái niệm phải giữ riêng:

1. **Gateway readback:** tại thời điểm T, gateway cấu hình trả bytes khớp digest/size.
2. **Receipt verification:** chữ ký receipt hợp lệ dưới key được operator tin và bind đúng transaction. Worker generation verifier hiện không thực hiện bước này.
3. **Retention:** provider tiếp tục giữ/retrieve bytes trong tương lai. Mốc ngày 56 của sản phẩm không là bằng chứng provider cấp 56 ngày mới.
4. **Consensus/storage proof:** proof/state chain của network; không được chứng minh bằng gateway hay receipt signature. Không có consensus assertion trong evidence đã kiểm.

Writer journal bảo thủ chặn duplicate operation kể cả verified replay (`uploader.ts:119`); không có reconcile/read-result recovery path tự động. Điều này tránh blind resubmit nhưng có thể làm retry Git object đã upload, chưa register, bị kẹt. Cần recovery by exact operation/locator/readback, không xóa journal hoặc mint operation mới để né guard. SDK có thể có retry nội bộ ngoài bridge; chưa audit toàn dependency graph, không quảng bá exactly-once provider write.

### 5.2 Akash: truy vết từng bước

| Bước | Trạng thái và bằng chứng |
| --- | --- |
| Build artifact → OCI registry | Verifier/reader có; real builder/publisher/registry chưa có acceptance. |
| Deployment manifest | Typed spec/deployment intent có; SDL/resource/secret translation và authenticated provider manifest upload chưa triển khai. |
| Authenticated Node adapter | Có request signing domain/body/path binding, audience/TTL, mandatory current authorize port, SQLite inbox/journal. Fixture-only verification; không service provisioned được xác minh. |
| Chain identity preflight | `sdk.mjs:38` latest block/header chain allowlist + height, rồi lookup owner/dseq; HTTPS origin operator-controlled. Có gRPC loopback test, không approved Sandbox endpoint được quan sát. |
| SDK/gRPC | Exact alpha.46 manifest/lock; Node boundary; Worker không import SDK transport. README artifact correspondence là báo cáo lịch sử có phạm vi, không full supply-chain attestation. |
| Independent signer/sequence/fencing | Chưa triển khai; API Ed25519 key không là Akash wallet. |
| Broadcast/chain tx confirmation | Chưa triển khai; không transaction gửi trong audit. |
| Bid/lease/provider acceptance | Chưa triển khai transport; deployment existence không chứng minh lease ready. |
| Runtime health/endpoint/logs | Adapter trả lease/runtime unknown; không runtime logs/manifest/provider health path. |
| Update/stop/expiry | Chỉ intents/blocked lifecycle; không chain close. |
| Ambiguous outcomes | Adapter read errors unknown và journal replay có; transaction ambiguity protocol mới là yêu cầu chưa có executor để chứng minh. |
| Liability/escrow settlement | Reservation settlement helper có SQL semantics; không có verified chain cost/closure ingestion và economic ledger end-to-end. |

**Kết luận riêng Akash:** hệ thống quản lý intent và đọc observation deployment; không thực sự deploy workload. Không thể “bật live” chỉ bằng thêm signer env var. Không Mainnet fallback; `akashnet` family được từ chối trong admission/adapter/preflight. Approved Sandbox allowlist vẫn phải do operator/Founder xác định, không suy từ chữ “sandbox”.

### 5.3 Builder, source, provenance và registry

| Mắt xích | Đã có | Chưa được chứng minh/còn thiếu |
| --- | --- | --- |
| Source registration | Owned project record, immutable source/config, digest/size/schema validation | Archive bytes chưa resolve/read tại registration; state unverified. `archive_ref` là user khai báo owned-reference intent, không chứng minh ref tồn tại/owned. |
| Archive validation | `source.ts:200`: actual ustar parser, checksums, paths, types, no links/devices/extensions, mode/size/count/ratio/parent conflicts; `prepare.ts:8` bind real file bytes definition/lock digests | Không extractor/execution sandbox/service wired; không source fetching URL/SSRF-tested fetch broker thực. |
| Trusted source verification | Port + fresh matching evidence; gọi trước admission/dispatch | Implementation owned source resolver/verifier ngoài Worker chưa có. Không gọi metadata registration là provenance-verified. |
| Isolated build | Finite policy and authenticated client request, recipe/image digest pins; durable dispatch/cancel fences | VM/microVM supervisor, nonroot/fs/metadata/network isolation, cache safety, scanners thực chưa triển khai/xác minh. |
| Publisher | Strict publication request/staging ref validator, trusted provenance key protocol | Chưa trusted service push image/scanner attestation/registry credentials isolation. |
| Registry read | `registry.ts:18`: exact approved repository TLS, no arbitrary URL/redirect/challenge auth fallback, bounded reads + digest | Registry availability, TLS/pull credentials lifecycle, Akash pull connectivity/architecture, retention/GC chưa live tested. |
| Completion verification | `provenance.ts:240` input match, publisher signature, timing, retention assertion, index/platform manifest/config/layers bytes/hash/count/size | Registry retention assertion không đảm bảo vendor sẽ không GC; không provider pull or successful execution proof. |
| Product association | Forge release→chosen OCI digest→Fullstack link trong batch | Build→verified artifact→service/Site/Forge release association chưa end-to-end. |

Một digest được ghi vào release, một signed provenance fixture, và một registry GET thành công là ba mức chứng cứ khác nhau. Không bằng chứng đơn lẻ nào trong số này chứng minh sandbox đã build thành công, trusted publisher đã push image thật, Akash provider pull được, hoặc app đã healthy.

### 5.4 Consumers, renewal, expiry và vận hành

| Hạ tầng | Sẵn sàng | Gate bắt buộc |
| --- | --- | --- |
| D1 + DO v2 | Local config/migrations và runtime fixture tests có; deployed state chưa xác minh | Sandbox provision/migrate/backup/restore rehearsal; authority cutover rõ. |
| Outbox/inbox/reconcile | Library helpers có, giữ unknown/manual attention đúng | Operated consumer, durable schedule, lease expiry recovery, bounded retries và alerts. |
| Build dispatch/log storage | Helpers/ports/client có | Service ingress authentication, staging/blob/log store, consumer và retention enforcement. |
| Trusted workload observations | Server-only strict ingestion/evidence journal | Adapter-client mapping/credential broker, resource correlation, freshness polling; không public callback tự tin JSON. |
| Storage renewal | Chưa effect/scheduler | Native writer pipeline, approved policy, fresh generation evidence, CAS route consistency và failure recovery. |
| Deployment expiry | Metadata helper + scheduled hook có; no cron configured | Clock-driven schedule, stop effect + confirmation, orphan responsibility và alerting. |
| Cleanup/liability | Reservations giữ khi unknown, settlement helper có | Verified closure/gas/escrow receipts, one-time settlement, credential revocation/staging/log deletion. |
| Operational recovery | Chưa có evidence restore/drill/runbook hoàn chỉnh | Account/key backups, D1/DO export/restore, journal consistency, consumer restart/orphan drills; không tự phục hồi real incident trong audit. |

### 5.5 Chất lượng và kiểm thử

Không thực thi test nào: ngay cả tests có fixture an toàn vẫn tạo/xóa file, migrate DB hoặc mở local server, không phù hợp giới hạn chỉ đọc của audit. Phân loại dưới đây dựa trên test source và cấu hình.

| Nhóm | Giá trị correctness có thật | Giới hạn bằng chứng |
| --- | --- | --- |
| Shared signing/v2 vectors | Canonical bytes, context tamper, semantic hash, strict paths/payload, possession separation | Chưa chạy lại, chưa đủ cross-language Rust v2 vectors vì Rust vẫn v1 bridge. |
| Worker control-plane | SQL rollback/CAS/auth race/nonce/idempotency/quota/tenant/settlement/lease fencing trên local runtime, không chỉ JS object mock | Local D1/DO khác failure/consistency/deployment live; no production migration/backup result. |
| Worker products | Complete readback corruption/timeouts, atomic evidence/pointer/history, AppForge immutability/link, desired vs observed, expiry races | Admission/provider ports injected; không lease, receipt, renewal upload hoặc hostname v2 effect thật. |
| Worker builds | Source/policy/auth guards, concurrency/cancel/stale callbacks, signature/registry bytes fixtures, unknown outcome giữ reservation | Không isolated build execution; no real registry publish/provider pulls. |
| Provider SDK tests | Actual SDK exports, real crypto receipt verifier với local RSA signature, tamper; bounded local journal | Không provider-issued receipt/funding/storage retention. |
| Akash adapter | Request signing/replay/authorization/journal persistence và actual SDK gRPC encoding/decoding qua loopback | Không official Sandbox chain/provider/certs/sign/tx/manifest/logs/close. |
| Rust | Object/protocol tests và anonymous local clone; no real home key access trong protocol fixture | Không native upload→real receipt→generation/account quota→remote Git acceptance. |
| CLI lifecycle | Subprocess signed CLI→local Worker/D1, metadata cả bốn domains, semantic retry/usage/audit | Không source execution/publication/runtime deployment; `workloads.create` có thể chỉ stopped metadata. |
| Browser | Bảy source-defined tests, local Worker services, encrypted import, signed metadata, blockers, phone/theme basics | Không provider effects; single Chromium; chưa toàn keyboard/400% zoom/reduced-motion/stale/race/accessibility matrix. |
| Lint/typecheck/build | Có scripts/CI; narrow linter, declaration-only adapter checking đã ghi PH-19 | Không chạy lại; build success nếu có cũng không chứng minh provider lifecycle. |

Những số `130 Bun / 14 Node / 90 Worker / 6+2 Rust / 7 browser` trong status là **reported historical results**, không dùng làm kết quả tái xác minh của audit. Không có coverage percentage được đo; không kết luận exhaustive coverage từ số test. `providers/README.md` còn ghi một command/count cũ và nói Akash SDK chưa executed, trong khi adapter README mới hơn mô tả loopback test; phải đọc scope/package và code thay vì gộp thành live verification.

Khoảng trống acceptance cần bổ sung: configured-native-Git gate; new authorized key writes stable alias sau rotation; real source→sandbox→publisher→registry→provider pull; static source→verified generation→hostname; renewal ngày 52/56 với old-age reference; process crash sau external effect trước receipt; ambiguous tx sequence; confirmed stop/escrow settlement; consumer outage/restart/orphan discovery; sensitive log redaction; dependency outage/no fallback; bounded load/abuse; fixture root symlink/environment credentials; CI clean checkout và repeatable browser state.

## Phần 6 — Kế hoạch khắc phục theo ưu tiên

Giữ nguyên bốn domain Free, Irys-native Devnet, 56/day-52 target, Akash Sandbox Preview, Worker control plane/Node adapter/independent signer, Free AppForge metadata/references. Không cần rewrite toàn bộ. Thứ tự tối ưu là khóa containment và control-plane safety, hoàn thành một storage vertical slice dùng chung Bucket/Site/AppForge, song song hoàn thiện builder/compute safety, rồi tích hợp bốn workflow.

### P0 — Bảo mật, mất dữ liệu và ngăn ngừa sự cố nghiêm trọng

| Nhiệm vụ | Mục tiêu/công việc cụ thể | Dependency | Điều kiện hoàn thành | Cách xác minh |
| --- | --- | --- | --- | --- |
| P0.1 Test boundary | Central fixture/cleanup helper; root env allowlist; no real home mounts/credentials; direct key tests cần fixture capability; ephemeral network-denied sandbox | Technical implementation; không cần đổi product | Test không có quyền ghi real home kể cả code test resolve sai HOME; no absolute live configs inherited | Sandbox negative tests trên disposable sentinel/readonly mount, Bun/Node pre-import HOME matrix; không dùng lost directory thật |
| P0.2 Incident evidence/custody | Retain exact available logs/revisions; designated incident owner; backup/snapshot assessment là quy trình riêng | Founder chỉ định custodian/admin cho recovery nếu muốn | Rõ known/unknown, public fingerprint inventory nếu có, backup plan; không tạo replacement authority | Review evidence/runbook; recovery rehearsal chỉ fixture; real restore phải scope riêng |
| P0.3 Native Git gate | Gate trước upload, không dựa missing env; align status; bảo vệ per-account authorization/accounting integration | PH-01 | Mọi write entrypoint bị chặn rõ khi generation pipeline thiếu, historical reads còn dùng được | Spy/instrument uploader trong fixture có config giả hợp lệ: calls=0 trước authorization; không upload thật |
| P0.4 Authority cutover/rotation | Required D1/opt-in marker; fail closed migrated installation thiếu authority; implement current-key→stable-alias v2 writes | D1/DO command receipts | Revoked key không ghi v1/v2; new current key vận hành alias cũ; mất binding không restore quyền đã revoke | Revocation/cutover/rollback race tests, cross-client rotated-key writes, public read compatibility |
| P0.5 No-spend-before-cleanup gate | Independent signer/cleanup contract và operator ownership phải có trước create/spend enablement | P1 signer/executor implementation | Không configuration-only enablement có thể tạo lease không có stop path; freeze new spend vẫn cleanup được | Policy/capability negative tests và authorized Sandbox close-first acceptance sau khi được phê duyệt |

### P1 — Các dependency khóa chức năng live

| Nhiệm vụ | Mục tiêu/công việc cụ thể | Dependency | Điều kiện hoàn thành | Cách xác minh |
| --- | --- | --- | --- | --- |
| P1.1 Approved policy + Sandbox control plane | Versioned exact finite quotas/meters/sponsorship/global ceilings; D1 provision/migrations/backup/config, no defaults guessed | Founder numeric approvals và bounded infrastructure authorization | Missing policy blocks chargeable work; all four domains retain metadata/read/cleanup; config deployable | Schema/constraint/runtime tests + reviewed policy records; Sandbox restore rehearsal |
| P1.2 Native storage vertical slice | Trusted signer/receipt key/gateway; account scoped upload authorization/reservation; durable receipt + complete readback; activation; integrate Git mapping; completed-result reuse và repeated-chunk deduplication (PH-20) | P0.3, P1.1, validated Irys Devnet capability | Bucket upload/read/export/Git push-fetch và verified generation đủ; no Turbo write fallback | Authorized bounded Devnet object matrix: receipt/readback independently, corruption/partial/unknown journal recovery; retention chưa claim nếu chưa observed |
| P1.3 Site serving | D1 Site/channel/binding→generation-aware reader, build/local output path, immutable release/history and rollback | P1.2 | Public hostname trả đúng activated bytes; failure không đổi active release/binding; CLI native gate được gỡ bằng evidence | Sandbox hostname tests actual content hashes + legacy route regression + stale/CAS failures |
| P1.4 Isolated builder + publisher + OCI registry | Owned source staging verifier, strongly isolated runner, reviewed recipes/scanners, trusted publisher push + signed provenance, pull-only registry/provider credentials | Founder runner/registry/privacy/custody scope, finite build policy | Source bytes verified→isolated build→real OCI push→all digest bytes verified; no credential crossover | Sandbox escape/SSRF/archive/time/CPU/PID/egress tests và independent registry pull; provider pull acceptance riêng |
| P1.5 Akash signer/effect executor | Approved chain/provider; independent policy signer, lossless amounts, durable sequence fencing, canonical allowed msgs, exact tx journal, broadcast/query-before-resubmit, manifest/lease/status/logs | P0.5, P1.1, P1.4 or verified prebuilt artifact path | Create/update/stop confirmed; provider app health distinct; Mainnet always reject; unknown retains liability | Explicitly authorized Sandbox lifecycle + timeout/crash/sequence/duplicate/close tests; never Mainnet |
| P1.6 Operated consumers | Outbox delivery, build dispatch/reconcile có durable pre-effect/attempted phases (PH-21), cancel terminal outcomes (PH-22), authenticated observation ingestion, expiry/cleanup polling, alerts and ownership | Stable ports/services P1.2–P1.5 | Accepted external operation progresses/reconciles without browser; no silent dropped responsibility | Restart at each persisted step; duplicate delivery/lease loss/backlog/orphan test; reconciliation lag monitoring |
| P1.7 AppForge useful end-to-end | Wire trusted reference verification, scoped Irys metadata/manifest backup + history, exact verified artifact→Fullstack link | P1.2; deployment association also P1.5 | Create→draft→release→verify→backup→inspect/retrieve works in Free; partial refs explicit; no binary/media endpoint | Actual authorized Devnet backup readback; missing reference/unsupported artifact/cross-tenant/immutable snapshot tests; deployment links observe real workload only after provider gates |

### P2 — Tính ổn định, recovery và tích hợp liên domain

| Nhiệm vụ | Mục tiêu/công việc cụ thể | Dependency | Điều kiện hoàn thành | Cách xác minh |
| --- | --- | --- | --- | --- |
| P2.1 Renewable generations | Day-52 due scheduler, fresh publication age evidence, bounded renewal saga, complete verify + CAS, failed history và active preservation; release-scoped Site generation indirection và Forge backup records (PH-23) | P1.2/P1.3/P1.7; approved storage sponsorship/grace | Không dùng readback reset tuổi storage; không advance partial; Bucket/Site/Forge đúng scopes | Time-controlled fixture + authorized Devnet generation replacement; old object/readback-age case; long-term retention observation tách riêng |
| P2.2 Build/artifact association | Verified artifact model bind build/source/config/provenance/digest→Site/service/Forge release; static-output pipeline | P1.4 và P1.2 | Source-to-site và source-to-Fullstack workflow không phải copy digest tự khai; stale completion không autoactivate | E2E immutable association, manual activation, wrong-tenant/build/digest tests |
| P2.3 Legacy distributed recovery | DO-local command receipt/outbox; projection reconciliation; stable-alias authority migration; completed upload reuse/repeated-chunk dedupe và exact unknown journal recovery (PH-20) | P0.4 | Commit-success có receipt dù KV/catalog lỗi; retry trả original effect; no ref duplication | Failure injection sau ref commit/trước KV/catalog; offline restart và authoritative refs compare |
| P2.4 Closure/cost settlement | Correlated chain/provider closure/gas/escrow receipts, append-only cost entries, unique settlement, safety orphan polling | P1.5/P1.6 | Desired stopped không coi là closed; no refund unknown; fee/spend/refund tách rõ denomination | Confirmed close/failure/timeout/duplicate receipt matrix, operator alert & budget freeze |
| P2.5 Honest statuses/log safety | PH-14 canonical replay status; freshness thresholds; log redaction ingestion/display, retention/rate, bounded redirect-rejecting legacy transport; scope-safe Dashboard feedback và unknown-command recovery (PH-24–26) | Approved log policy + P1 services | UI/API consistent accepted/unknown/ready/closed; secrets excluded from captured fixture logs | Replay transitions, forged/stale observations, synthetic secret log corpus, bounded stream/export tests |
| P2.6 Key/DB/journal recovery | Approved pre-enrolled recovery protocol; encrypted backups, custody/restore ownership; cancellation/revoke safety events | Founder recovery/custody policy, existing active authority | Recovery không invent old signature; restores preserve command tombstones/sequence liabilities | Fixture quorum/delay/veto + D1/DO/journal restore drills, unauthorized/stale recovery tests |
| P2.7 Repeatable QA/CI | Fresh browser state/root per run, targeted test gaps PH-13/19–26, dispatch phase/crash recovery và mọi cancel terminal outcome (PH-21/22), reviewed commit and remote CI evidence | P0 isolation | Clean checkout CI và repeat run độc lập; no hidden local dependency | CI artifact revision mapping, repeated fixture runs; broad provider acceptance chỉ khi authorization riêng |

### P3 — Tối ưu, hoàn thiện và cải thiện vận hành

| Nhiệm vụ | Mục tiêu/công việc cụ thể | Dependency | Điều kiện hoàn thành | Cách xác minh |
| --- | --- | --- | --- | --- |
| P3.1 Design workflow completion | Resource/workspace permalink, guided source/artifact forms, index/filters, log viewer, settings/key lifecycle UX; canonical tokens và a11y | P1/P2 stable APIs | Founder-approved design flows dùng được ở cả bốn domains, không raw IDs bắt buộc mọi bước | Light/dark × 320/768/1280 × empty/error/stale/denied; keyboard/focus/reflow/reduced-motion |
| P3.2 DB retention/abuse/load | Expired nonce/temp guards prune; no idempotency tombstone loss; metadata rate/count budgets, query indexes | Approved retention and finite count policy | Bounded DB growth theo workload, no unbounded public/tenant metadata amplification | Load/rows-scanned/retention regression và WAF/app limit evidence |
| P3.3 Operational observability | Dashboards/alerts cho reconcile lag, renewal at risk, unknown tx, cleanup pending, liabilities; incident/runbook ownership | Operated consumers | Every external unknown has owner/evidence/retry/manual action; no fake aggregate balance | Outage/fire-drill with alert delivery/ack resolution in approved ops environment |
| P3.4 Maintenance/supply chain | Expand meaningful static checks; pin reviewed toolchain/CI actions; dependency vulnerability/provenance review và SBOM theo risk | Clean reviewed revision | Narrow checks không bị mô tả là whole-system guarantee; release reproducible and attributable | Artifact hashes, source/lock mapping, remote CI evidence, focused dependency review |

**Release gate ngắn nhất:** không cần đổi stack/provider. Hoàn thành P0, cấu hình approved finite Sandbox, nối storage slice dùng chung, builder/registry/publisher, signer/close-first executor và operated consumers; rồi chứng minh bốn workflow Free bằng actual scoped provider evidence, cùng failure/recovery matrix. Không release hai domain như placeholder để né gate; cũng không xem metadata milestone là production readiness.

## Phần 7 — Các quyết định cần Founder phê duyệt

Chỉ các quyết định vượt quyền kỹ thuật sau đây còn cần xác nhận. Chọn SDK patch/viết guard/index/test/repair contract là kỹ thuật trong định hướng hiện tại, không cần hỏi lại kiến trúc hoặc thương mại đã duyệt.

| Quyết định | Nội dung cần phê duyệt | Vì sao vượt quyền kỹ thuật / không mở lại điều đã chốt |
| --- | --- | --- |
| F-01 Numerical policy/risk budget | Exact Free account/workspace/product counts, storage attribution/window, build time/concurrency/resources, Preview lifetime/concurrency, logs, Irys sponsorship, Akash gas/escrow và global loss ceilings, grace/rollback/retention | Tác động chi phí/rủi ro thương mại; tài liệu authoritative nói chưa có bảng số approved. Không hỏi lại việc cả bốn domain ở Free. |
| F-02 Custody/recovery/incident owner | Recovery enrollment quorum/delay/veto/notifications, designated backup/secret/provenance/signer operators; nếu muốn recovery real incident, scope administrator/backup assessment riêng | Có authority/custody và rủi ro dữ liệu thực; audit này không authorization cho recovery hoặc identity replacement. |
| F-03 Runner/registry/publication privacy | Chọn operating service/vendor/cost owner trong boundary đã duyệt; public/private source/image consent, private-pull support và data retention | Quyết định vendor/privacy/chi phí ngoài việc implement client; không thay Irys bằng OCI hay đổi compute provider. |
| F-04 Bounded live Sandbox authorization | Approved isolated Akash chain/provider, Devnet endpoints/trust/signer provisioning, finite funding/sponsorship ceilings, acceptance test scope/stop conditions/cleanup owner; quyền provision infrastructure | Bất kỳ effects thật cần scope rõ. Không tự cấp signer, gửi giao dịch hay bật Mainnet. |
| F-05 Legacy cutover và custom-domain scope | Stable-alias migration/rollback, designated system owners, external-domain DNS/TLS capability/ownership nếu muốn expose | Có dữ liệu legacy/cutover và public ownership semantics. Không hồi sinh FlashNS thành sản phẩm thứ năm, không xóa dữ liệu cũ. |

Không yêu cầu Founder quyết định lại: bốn domain Free; Irys-native new writes/legacy read compatibility; Irys Devnet renewable 56/day-52 policy; Akash Sandbox Preview-only; Worker control plane + Node adapter + separate policy signer; AppForge Free metadata/manifests/references không binary/media upload; source builds cần isolation/OCI provenance; no automatic redeploy sau expiry/stop; Mainnet chưa được phép; Aleph ngoài scope hiện tại.

## Phụ lục — Phạm vi, evidence và giới hạn

### A. Tài liệu và code đã đối chiếu

Đã đọc đầy đủ: `stage-b-architecture.md`, `design.md`, `design-tokens.css`, `IMPLEMENTATION-STATUS.md`, `KEY-DIRECTORY-INCIDENT.md`, `DEVELOPMENT.md`, `packages/providers/README.md`, `packages/akash-adapter/README.md`, product/build `API.md`; thêm inventory, manifests, lock pins, CI/local/deploy configs và scoped code/tests liên quan.

Các trust paths được kiểm tra trực tiếp gồm shared canonical/v1/v2 signing/validation; CLI key lifecycle/control/upload/helper bridge; Worker entrypoint/core/catalog/Repo DO; control-plane identity/commands/private queries/delivery/settlement và migrations; products/contracts/domain/router/readback/runtime/reconciliation; builds/contracts/domain/router/ports/delivery; providers SDK/storage/uploader/adapter client; Node Akash service/protocol/sdk/journal/server; build source/archive/prepare/client/publisher/provenance/registry; Dashboard components/controllers/navigation/import và browser tests; root runner/CLI lifecycle/Rust protocol tests. Kiểm tra độc lập theo các nhánh chuyên môn đã được hợp nhất; các finding chính được đối chiếu lại với line/function cụ thể.

Không khẳng định đọc từng dòng dependency transitive, generated package/tarball source maps, mọi landing content, lock entry hoặc toàn lịch sử repository. Không dùng archived `docs/` làm authority thay ba file gốc. Working tree có nhiều modified/untracked files và docs deletions từ trước audit; không restore/reset/checkout/xóa chúng. Một lệnh thử đọc tên `.github/workflows/ci.yml` báo không tồn tại; file CI thực tế đã đọc là `.github/workflows/validate.yml`.

### B. Không có operational proof bị suy đoán

Không đọc `.env`, credential/key files, external secret managers, provider dashboards, remote chain/Cloudflare/D1/registry state, real lost key directory hoặc raw filesystem device. Không có logs forensic nguyên gốc của delegated agent được xác minh. Do đó:

- Không kết luận đã deploy D1/adapter/builder ở ngoài repository hay chưa; chỉ kết luận entrypoint/config/source hiện diện có/thiếu gì.
- Không xác nhận tarball download/hash hoặc test pass lịch sử bằng cách lặp execution; chỉ xác nhận manifest/lock pins và test implementation.
- Không xác nhận bytes/provider resources/funds còn tồn tại hay đã mất trên mạng thật.
- Không gán lỗi live provider cho source code nếu không có evidence; không coi fixture verified là live verified.
- Không có lý do từ bằng chứng hiện tại để rewrite toàn bộ kiến trúc hay đổi scope/provider/commercial direction.

### C. Fingerprints tài liệu authoritative

Đã tính SHA-256 bằng đọc file; khớp các giá trị status ghi, không sửa tài liệu:

```text
388b721681cc1e2401609832ec447fa379e79c66872c16ac6d5c5a3c26192610  stage-b-architecture.md
570d8b066b59a6b6505b9821439ee5ce0b0f9aee7e6938351c2c62a34f0914f1  design.md
fedc854a004fe3eb7c1e12c5f02858fe761eb4ae86b99d536e5958371ed3fb92  design-tokens.css
```

Báo cáo là đánh giá độc lập có giới hạn từ working tree hiện tại. Để nâng mức chứng cứ lên live readiness phải có authorization hạ tầng rõ ràng và acceptance evidence gắn revision/operation/provider receipt/confirmation/cleanup thực; không thể thay bằng thêm một dòng “implemented” trong status.
