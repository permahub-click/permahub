# Permahub — Đặc tả thiết kế UI/UX đề xuất v1

**07/12/2026 · Chờ duyệt thiết kế · Chưa triển khai vào ứng dụng**

Bản này cụ thể hoá hướng workspace của [thiết kế hiện có](</home/bernieweb3/projects/permahub/design.md>) thành các màn và luồng để xem xét. Không tự thay thế tài liệu authoritative, chính sách Free hay hợp đồng API. [Audit UI/UX](</home/bernieweb3/projects/permahub/design-review/2026-12-07/ui-ux-audit.md>) ghi bằng chứng và mức ưu tiên.

## 1. Hướng thiết kế

**Workspace rõ việc, rõ trạng thái.** Developer đến để tìm tài nguyên, publish một phiên bản, kiểm tra kết quả và phục hồi khi có lỗi. Giao diện cần đi theo bốn việc đó.

Các quyết định xuyên suốt:

1. **Task trước protocol.** Người dùng chọn Site/release/source có tên và trạng thái; raw ID, JSON và version ở chi tiết nâng cao. Hệ thống vẫn kiểm tra quyền, version và scope thật.
2. **Tài nguyên là trung tâm.** Có index, trang chi tiết, lịch sử và permalink. Form tạo/cấu hình không chiếm toàn bộ trang thường trực.
3. **Bằng chứng trước tín hiệu thành công.** Requested, verified, active, ready và reachable là các sự kiện khác nhau. Mỗi trạng thái quan sát có thời điểm, phạm vi kiểm tra và đường phục hồi.
4. **Nhất quán nhưng không làm phẳng sản phẩm.** Cùng shell, type, controls và feedback; Bucket, Site, Fullstack, AppForge có cấu trúc chi tiết phù hợp nhiệm vụ của mình.
5. **Giữ nhận diện đang có.** Nền green-gray, bề mặt trung tính, lime cho hành động chính, trạng thái dùng semantic colors. Không tạo logo mới, không thêm chart/gradient/animation trang trí.

UI trong prototype dùng **tiếng Anh** để tiếp nối sản phẩm hiện tại. Báo cáo/spec dùng tiếng Việt. Bản địa hoá đầy đủ là công việc riêng; mọi layout vẫn phải chịu được nhãn dài và dấu tiếng Việt.

## 2. Phạm vi nhìn thấy trong prototype

Mở [prototype độc lập](</home/bernieweb3/projects/permahub/design-review/2026-12-07/prototype/permahub-redesign.html>) bằng trình duyệt; không cần chạy server. Thanh **PERMAHUB / DESIGN V1** là công cụ review nằm ngoài UI sản phẩm. Nó cho đổi màn, light/dark và state của resource list; trạng thái Network error cũng kích hoạt minh hoạ lỗi publish.

| Màn | Quyết định thiết kế thể hiện |
|---|---|
| Landing | Cùng một câu chuyện bốn sản phẩm; lợi ích + giới hạn ngắn; CTA vào workspace |
| Connect identity | Một bước một việc; kết nối identity/account/workspace; Advanced cho ngoại lệ |
| Workspace overview | Attention → resources → activity; usage đặt phụ, storage/compute tách biệt |
| Bucket | Index tài nguyên, renewal và Git thuộc cùng sản phẩm |
| Static Sites | Index Site với trạng thái và CTA tạo Site |
| Site detail | Release history, active pointer, verification failure, address, storage, settings |
| Publish release | Wizard Site → verified content → review; lỗi giữ dữ liệu; retry |
| Fullstack | Khả năng triển khai được giải thích trước; service metadata vẫn có giá trị |
| Preview detail | Desired/chain/lease/application/endpoint được phân biệt; stop request có xác nhận |
| AppForge | Immutable metadata releases và availability của references là hai điều khác nhau |
| Usage | Measurement, unit, period, limit và observation; không có % khi limit unknown |
| Activity / Settings | Contextual evidence, identity memory, theme và recovery entrypoint |

Danh sách chọn màn có 12 route mẫu; publish và các action là dialog bổ sung. Điều hướng dùng hash để duyệt thiết kế, **không phải route triển khai**.

**Dữ liệu hoàn toàn minh hoạ.** Tên Northstar, count, ngày, limit 1 GiB/60 phút, revision và trạng thái không đến từ tài khoản thật, không phải offer Free hoặc quota cần duyệt. Prototype không gọi HTTP API, không đọc file key, không lưu bí mật. Form tạo tài nguyên và publish mô phỏng kết quả; dữ liệu index minh hoạ không phải một database có CRUD/persistence đầy đủ.

Prototype thể hiện composition và một số interaction chính, chưa chứa reference editor hoàn chỉnh, đầy đủ source-build wizard, runtime log transport, secret management, recovery thật hay mọi trạng thái của mỗi màn. Các yêu cầu tiếp theo bên dưới là **spec**, không phải tuyên bố đã cài đặt các khả năng đó.

## 3. Cấu trúc điều hướng và màn

### Shell

Sidebar: workspace context → Overview → Bucket (Git included), Static Sites, Fullstack, AppForge → Usage, Activity, Settings → Quickstart. Header: breadcrumb + signing context gọn. Workspace selector giữ tên dễ đọc; account/key ID ở details.

Khi chưa kết nối, có entry Connect identity rõ ràng. Public legacy explorer vẫn truy cập được độc lập; không dùng bước đăng nhập như điều kiện mới cho public reads. Các legacy records không bị xoá hoặc âm thầm chuyển authority do redesign.

Sau kết nối, destination đầu là **Overview**, thay vì đưa người mới vào Bucket mà chưa có project context. Product index thuộc workspace; tránh selector project toàn cục khoá thao tác khi đổi sản phẩm. Trong flow cần project, chỉ cho chọn project đúng loại và hiển thị breadcrumb xác nhận.

Routes triển khai đề xuất tiếp tục grammar đã có trong [thiết kế gốc:87](</home/bernieweb3/projects/permahub/design.md:87>): `/w/:workspace/...`, product index, resource detail, release/deployment detail. URL không chứa key, secret hoặc payload nhạy cảm. Permalink chưa được triển khai trong bộ đề xuất này.

### Overview

Thứ tự:

1. Workspace title + một CTA “Create project”.
2. Việc cần xử lý có evidence: renewal due, verification failed, stale provider observation. Không có việc thì bỏ vùng này; không dựng “All healthy” nếu chưa biết.
3. Summary nhỏ của bốn product, chỉ số từ backend thật; workspace rỗng không dùng sample data.
4. Resource list với name/type/status/updated/action, tìm trong workspace, filter theo product.
5. Recent activity có actor/time/link resource; usage phụ với consumed/reserved/limit/period.

Tại mobile, attention và CTA không bị đẩy sau usage. Không bắt tải tất cả records để chọn một resource; thiết kế API/pagination theo hợp đồng có thật.

### Product index và detail

| Product | Index | Detail / CTA |
|---|---|---|
| Bucket | Name, generation/integrity state, renewal, updated | Files, repositories, generations, activity; “Review renewal”, “View clone instructions” |
| Static Sites | Name/address, active release, last publication status | Releases, Address, Storage, Settings; “Publish release” |
| Fullstack | Service, latest revision, observed readiness, expiry | Deployment timeline, Build logs / Runtime logs tách biệt, configuration, resources; “Deploy Preview”, “Stop Preview” khi đủ điều kiện |
| AppForge | Application, immutable version, reference/backup scope | Metadata, artifact references, releases, backup evidence; “Publish metadata”, “Verify references” |

Tên resource là link; nút menu/action riêng, không lồng button trong link. Technical IDs/digests vẫn có giá trị đầy đủ và Copy, nhưng không làm heading chính. Thời gian tương đối có exact timestamp trong chi tiết, dùng timezone rõ ràng.

## 4. Các luồng chính

### Connect identity

```mermaid
flowchart TD
  A[Open workspace] --> B[Load identity locally]
  B --> C{Valid key / passphrase?}
  C -- No --> D[Error next to field; retry]
  D --> B
  C -- Yes --> E[Signed identity lookup]
  E --> F{Account exists?}
  F -- Yes --> G[Choose workspace]
  F -- No --> H[Explain setup; explicit account claim]
  H --> G
  G --> I[Overview / first project]
```

- Có hướng dẫn tạo identity qua CLI và backup; không tạo browser wallet hoặc thay hệ identity trong redesign.
- Passphrase của encrypted key chỉ được xử lý cục bộ, không lưu hoặc gửi. Giữ cách xử lý key an toàn hiện có.
- Original key dùng IDs suy ra như controller hiện tại. Key được thêm sau có Advanced nhập assigned IDs. Không hứa mọi account đều tự tìm được từ public key nếu API không có khả năng đó.
- Environment được biết từ installation, không coi “Production” là lựa chọn sản phẩm/compute. Advanced chỉ mở khi trường hợp thực sự cần.
- Không có account: hiển thị “Set up this identity” với tên workspace và hậu quả; query không tự tạo account.
- Reload/close vẫn xoá key khỏi page memory. Có thể khôi phục vị trí resource từ URL an toàn sau reconnect; không lưu private key để giảm ma sát.
- Public owner explorer ở đường riêng, giữ nguyên read-only semantics.

### Static Sites: chuẩn bị và publish

**Bước 1 — Site.** Chọn workspace, project đúng loại hoặc tạo trong flow; nhập tên Site, xem assigned address. Phân biệt project metadata và Site resource, nhưng không buộc người dùng rời flow và nhớ ID giữa hai bước.

**Bước 2 — Content.** Chọn existing verified generation theo label, source revision, asset count, bytes và checked time. Không cho generation preparing/partial đóng vai content đã sẵn sàng. References chưa verified có flow chuẩn bị/check riêng.

**Ràng buộc hiện tại:** local-folder CLI deploy bị `NATIVE_ACTIVATION_UNAVAILABLE` trong [upload guard](</home/bernieweb3/projects/permahub/packages/cli/src/upload.ts:55>). Vì vậy không trình bày command này như fallback đang hoạt động. Nếu chưa có publisher/native activation, cho tạo metadata và xem existing verified content; upload mới phải có lý do blocked rõ, trước khi người dùng mất công cấu hình. Browser folder upload chỉ được thêm sau khi có capability và acceptance test thật.

Editor reference đề xuất: các field path, backend/network, locator, digest, byte size; thêm/bỏ dòng; validate từng field; raw JSON là Advanced tùy chọn. Không tự suy ra content tồn tại từ việc locator hợp lệ.

**Bước 3 — Review.** Tóm tắt Site/project/channel, content, active release, scope công khai và entitlement. Expected version được client lấy, không yêu cầu người dùng gõ. Recheck trước submit; client không thay server authorization/quota/integrity guard.

**Execution.** Chỉ dùng các command hiện có theo trình tự hợp lệ, mỗi command giữ operation ID/idempotency identity. Chưa có API orchestration thì đây là controller tuần tự đề xuất, không phải endpoint backend mới đã có. Timeline: request accepted → checking required assets → release ready → activation. Không dùng phần trăm tiến độ giả.

**Success.** “Content verified · release activated” chỉ sau evidence đủ; address routing/TLS có observation riêng. Cho link tới immutable release và activity.

**Failure/unknown.** Giữ active release, safe form values, operation ID; lỗi field gắn vào field, lỗi tác vụ có next action. Nếu network error khiến kết quả không rõ, query operation trước khi gửi một intent mới. Cancel trước provisioning khác Stop sau khi đã có compute.

**Rollback.** Chọn release từ history, kiểm tra lại retrievability/integrity, xem active pointer sẽ đổi, xác nhận phạm vi. Không sửa lịch sử release hoặc hứa xoá bytes đã publish.

### Fullstack Preview

- Cả source build và prebuilt digest-pinned OCI là đường được thiết kế; không biến prebuilt image thành thay thế duy nhất cho source workflow. Build chỉ được mở khi isolated builder/source/provenance/policy có khả năng thật.
- Availability card cạnh CTA cho biết network, policy và blocker. Metadata vẫn quản lý được nếu compute chưa mở. Không đưa provider setup nội bộ vào flow thông thường.
- Image, source revision, build configuration chọn từ records phù hợp; port/resource/environment có field rõ. Trường secret chỉ Set / Replace / Remove, không trả plaintext đã lưu. Secrets không có trong prototype hoạt động.
- Địa điểm/thời hạn hiển thị theo timezone người dùng, kèm offset rõ; review có timestamp UTC chính xác. Tránh bắt người dùng Việt Nam tự đổi giờ cho mọi expiry. Đây là đề xuất giảm ma sát, không kết luận mọi input UTC hiện tại đều gửi sai giờ.
- Banner thường trực “Akash Sandbox · Preview only · Not for Production”. Không bật Mainnet hay lựa chọn provider chưa có.
- Desired running, chain, lease, application readiness và endpoint reachability có từng label/source/observed time. Không có observation → Unknown/Not checked. Stale không dùng success như dữ liệu mới.
- “Stop Preview” mở dialog với tên service/revision/network, nói rõ termination, không resume, escrow settlement riêng. Initial focus là hành động an toàn. Sau submit hiển thị “Stop requested · closure not confirmed”; giữ row và audit trail.

### Bucket và AppForge

Bucket có Git như một loại nội dung, không tạo sản phẩm thứ năm. Generic file upload chỉ bật khi verified publisher sẵn sàng. Requested private metadata không được trình bày như private Git transport; public transport hiện có phải được nói rõ trước khi người dùng push.

AppForge Free là metadata/manifest/references; không có media/binary upload độc lập. Version release immutable; thay draft không sửa version cũ. “Manifest valid”, “references verified” và “complete binary backup” là ba kết luận khác nhau. Link sang Fullstack chỉ cho artifact loại phù hợp và đúng immutable digest; vẫn reauthorize Preview.

Renewal ghi đúng mục tiêu 56 ngày, chuẩn bị quanh ngày 52 như policy sản phẩm; không diễn giải thành SLA hoặc lifetime mới được bảo đảm từ một lần readback.

## 5. Visual system và component

Nguồn palette/type/spacing: [tokens hiện có](</home/bernieweb3/projects/permahub/design-tokens.css>). Prototype nhúng các giá trị tương ứng để mở offline; ứng dụng sau này import nguồn canonical thay vì copy thêm một bộ tokens.

| Vai trò | Quyết định |
|---|---|
| Nền / surface | `--ph-bg`, `--ph-surface`, `--ph-surface-raised`; tăng phân lớp bằng bố cục/divider |
| Chữ | `--ph-text`, `--ph-text-muted`; tránh dùng opacity để làm help text quá nhạt |
| Primary action | `--ph-accent` + `--ph-on-accent`; một primary cho mỗi vùng tác vụ |
| Link / selected / focus | `--ph-link`, `--ph-selected`, `--ph-focus` |
| Trạng thái | Info/success/warning/danger token pairs; icon + nhãn, không chỉ dựa màu |
| Border | `--ph-border` cho divider, `--ph-control-border` cho control cần nhận diện |
| Type | Inter hiện có/system fallback; monospace cho digest, code, path, logs |
| Kích thước | Page title 32px/1.2; section 18–24px theo vai trò; body/list 14px/1.5; form/reading 16px; utility 12px |
| Khoảng cách | Scale 4/8/12/16/20/24/32/40/48px; bố cục có khoảng cách giữa nhóm hơn giữa field cùng nhóm |
| Radius | Control 4px; panel 8px; dialog 12px |
| Density | Control hit area mục tiêu 44px; rows đủ chỗ cho tên/status đa dòng |

Components cần chuẩn hoá: AppShell, WorkspaceContext, Breadcrumb, PageHeader, ActionButton, ResourceList, StatusBadge, AttentionItem, Field/ErrorSummary, EmptyState, OperationTimeline, ReleaseHistory, IntegritySummary, UsageSummary, Dialog, CopyValue, TechnicalDetails.

One primary action không có nghĩa ẩn hành động phục hồi. Destructive dùng label rõ và style danger. Không dùng primary lime cho mọi success badge. Các con số chỉ được vẽ progress khi có consumed/reserved/limit thật, hợp lệ và cùng unit/window.

## 6. Responsive, accessibility và tương tác

- **Desktop ≥1200px:** sidebar 248px, header tối thiểu 64px, gutter 32px, nội dung tối đa 1280px. List và contextual summary chia cột khi đủ chỗ.
- **768–1199px:** navigation qua drawer có nhãn; gutter 24px. Dưới khoảng 900px contextual rail xuống dưới vùng chính. Task context/primary action vẫn ở đầu.
- **Phone ≤600px trong prototype:** gutter 16px, một cột; resource rows thành các nhóm name/meta/status/time/action có thứ tự đọc ổn định. Action wrap, không icon-only navigation cho bốn sản phẩm. Khoảng 601–767px vẫn dùng shell compact; triển khai cần kiểm tra các widths ở giữa, không chỉ device presets.
- **320 CSS px:** không có horizontal page scroll. Table/log thực sự hai chiều có labeled internal scroller; xung quanh reflow. Không dùng `overflow-x:hidden` để che lỗi.
- **Dialog:** tối đa 600px trong prototype, viewport trừ 32px, scroll nội bộ khi dài; actions không nằm ngoài safe area. Wizard step chuyển focus vào heading hoặc field đầu hợp lý; error summary nhận focus. Escape/cancel trả focus về trigger phù hợp.
- **Semantics:** landmarks, một h1, link cho navigation, button cho actions. Site tabs có ArrowLeft/Right/Home/End và roving tabindex; route navigation dùng aria-current.
- **Form errors:** name/label/description có liên kết, không placeholder-only. Summary links tới field, `aria-invalid` khi lỗi. Không xoá safe values khi retry; không giữ secret trong generic draft persistence.
- **Contrast/targets:** chữ thường ≥4.5:1; chữ lớn ≥3:1; essential non-text ≥3:1 theo ngoại lệ WCAG. 44×44px là mục tiêu touch của thiết kế, không gọi đó là minimum WCAG AA. AA SC 2.5.8 là 24×24px hoặc ngoại lệ phù hợp.
- **Text/reflow:** kiểm tra riêng 200% text resizing, 320px reflow và spacing overrides. Focus không bị header/overlay che hết. Tooltips không là nơi duy nhất chứa thông tin cần thiết.
- **Theme/motion:** sản phẩm giữ System/Light/Dark đã có; prototype cho duyệt Light/Dark. Không có motion cần thiết để hiểu trạng thái; luôn tôn trọng reduced motion.

Đây là yêu cầu triển khai. Kiểm tra tự động các mẫu không thay thế kiểm tra screen reader, touch, thị giác và toàn bộ tiêu chí WCAG.

## 7. Ma trận trạng thái và copy

| Tình huống | Copy / hành vi đề xuất | Điều kiện hành động |
|---|---|---|
| Workspace mới | “Start with your first project” | CTA chọn một trong bốn sản phẩm |
| Product rỗng | “Publish your first static site” / mô tả đúng khả năng | Tạo metadata được; publication gated theo capability |
| Không có kết quả tìm | “No matching resources” + Clear filters | Không đánh đồng với tài khoản chưa có tài nguyên |
| Loading | “Loading sites…” + skeleton giữ geometry | aria-busy/status; không dùng count giả |
| Lỗi mạng | “We couldn’t load your resources. Your resources haven’t changed.” | Try again, giữ filter/context |
| Field invalid | Nêu field và cách sửa ngay cạnh input | Summary/field focus, giữ dữ liệu |
| Policy/capability chưa có | “Compute deployment is not configured.” | Vẫn quản lý metadata, đọc và recovery được nếu authorized |
| Request accepted | “Request accepted” + operation link | Chưa hiển thị active/healthy |
| Verification failed | “The latest release wasn’t published. Your site still uses r18.” | Inspect failure / retry same operation khi hợp lệ |
| Version conflict | “This resource changed. Review the latest version before continuing.” | Reload evidence, giữ safe draft; không silent overwrite |
| Unauthorized | Identity/scope hiện tại và đường đổi đúng identity | Không tiết lộ private resource ngoài quyền |
| Provider stale/unavailable | Last known state + observation time | Refresh/reconcile, không tự kết luận stopped/failed |
| Stop accepted | “Stop requested · closure not confirmed” | Giữ row/history tới khi có confirmation |
| Metadata saved | “Metadata release recorded” | Không diễn giải là binary backup hay app chạy |
| Copy thất bại | Selectable full value + hướng dẫn copy | Không chỉ toast success giả |

Các trường hợp quota denied, permission, version conflict, long localized text, offline sau write và interrupted operation cần dữ liệu fixture/backend thật trong giai đoạn implementation; không được coi là pass chỉ vì có dòng trong spec.

## 8. Kiểm tra đã thực hiện trên bộ đề xuất

[Biên bản kiểm tra prototype](</home/bernieweb3/projects/permahub/design-review/2026-12-07/prototype/screens/verification.json>) và [script kiểm tra](</home/bernieweb3/projects/permahub/design-review/2026-12-07/verify-prototype.mjs>) lưu kết quả có thể chạy lại.

- Chromium: 12 route × 4 widths (320/390/768/1440) × 2 themes = **96 tổ hợp**, không horizontal document overflow trong ma trận đã thử.
- Search/filter/no-results, empty/loading/network error/retry đã thao tác.
- Onboarding demo, Site tabs, publish review/success/error/retry đã chạy; lỗi publish giữ tên/content đã chọn.
- Menu mobile: Tab ở trong modal, Escape đóng và trả focus. Dialog Stop: initial focus hành động an toàn, Escape và trả focus; submit chỉ hiển thị request pending.
- 12 route ở root font 200% không horizontal document overflow; Site có kiểm tra text spacing override. Đây là kiểm tra hình học, chưa chứng minh không có mọi clipping/overlap trong ảnh.
- Không JavaScript page error, không HTTP request từ prototype trong luồng đã thử.
- CTA Create site trong prototype có y≈153px desktop và y≈291px ở 320px, **bao gồm** review toolbar ngoài sản phẩm. Đây là số đo bố cục của sample state, không phải metric UX của user thật và không phải so sánh toàn bộ thời gian tác vụ.

Các ảnh desktop/mobile/dark được tạo từ prototype. Do hạn chế công cụ đọc ảnh, chưa có pixel-level visual review; cần người duyệt xem trực tiếp. Chưa chạy NVDA/VoiceOver, browser khác, thiết bị touch thật hoặc end-to-end provider.

## 9. Tiêu chí duyệt và thứ tự triển khai sau duyệt

Phần cần duyệt bây giờ là hướng thị giác, IA, độ ưu tiên thông tin và flow. Quota mẫu, provider activation, API mới, Mainnet hay policy thương mại không nằm trong quyết định duyệt này.

| Giai đoạn đề xuất | Kết quả cụ thể | Điều kiện nghiệm thu |
|---|---|---|
| 1. Shell + onboarding | Context gọn, identity flow, Advanced đúng chỗ, tài liệu cùng thông điệp | Key gốc kết nối không gõ ID thủ công; giữ legacy public reads và key-memory model |
| 2. Resource indexes/details | Tên/status/time/action, scoped search, permalink | Tìm và quay lại đúng resource sau reauthorization; không dùng raw DTO làm summary |
| 3. Error/recovery + Site flow | Field errors, timeline, chọn verified generation, review activation | Sai dữ liệu thấy nơi cần sửa; failure giữ active release; unknown outcome query trước retry |
| 4. Product-specific flows | Fullstack observed state/stop, Bucket renewal/Git, AppForge references | Unknown không thành healthy, stop accepted không thành closed, metadata không thành binary backup |
| 5. Live capability release | Upload/build/provider actions chỉ bật khi thực thi thật đủ | Có authorized end-to-end test, quota/capability checks và error/recovery trên môi trường phù hợp |

Triển khai dùng Astro/TypeScript và components/controllers hiện có. Không yêu cầu React, thư viện state, icon package hoặc server mới. Mapping UI mới vào API chỉ sau khi đọc contract thực; capability endpoint chưa có thì cần thiết kế hợp đồng nhỏ rõ ràng, không tự đoán tên endpoint hoặc bật action bằng state frontend.

Mọi thay đổi ứng dụng phải đợi bạn duyệt. Bộ đề xuất hiện tại được lưu riêng và không thay đổi behavior của Permahub.
