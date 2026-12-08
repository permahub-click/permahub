# Permahub — Thiết kế UI/UX prototype v2

**07/12/2026 · Prototype v2 để duyệt · `/docs/` đã có implementation theo v2**

**Bổ sung Documentation:** [Đặc tả docs v2](./docs-v2.md) và [bản duyệt docs độc lập](./docs-v2.html) mở rộng v2 với một hệ thống tài liệu 14 trang, search, sidebar, TOC, dark theme và legacy links. Phần docs này đã triển khai trong source; trạng thái simulation/giới hạn của các màn workspace prototype bên dưới vẫn áp dụng riêng cho chúng.

**Hướng v2:** một nơi làm việc quen thuộc với developer, có trọng tâm rõ ở mỗi màn và luôn phân biệt được điều đã yêu cầu với kết quả đã được xác minh.

Mở **[prototype v2](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/permahub-v2.html>)** bằng trình duyệt. Đây là một file HTML độc lập, không cần cài đặt hoặc chạy server. Nội dung UI tiếp tục dùng tiếng Anh như sản phẩm hiện tại; tài liệu bàn giao dùng tiếng Việt.

## Cách duyệt

Nút **V2 · Design preview** ở góc dưới mở bộ chọn màn, light/dark và các trạng thái minh hoạ. Công cụ này nằm ngoài UI sản phẩm. Default mở Landing; có thể đi vào Workspace từ nút Explore hoặc chọn màn trong bộ điều khiển.

Nên duyệt theo thứ tự:

1. **Landing → Connect identity → Overview:** thông điệp, hướng bắt đầu và tổ chức ngữ cảnh.
2. **Overview → Find → Site:** tìm resource, tiếp tục công việc và cách ưu tiên việc cần xử lý.
3. **Site → Release r19:** phân biệt release đang active với lần publish mới thất bại.
4. **Site → Publish release:** chọn content, label, review và kết quả. Chọn Network / publish error ở bộ điều khiển trước submit để thử lỗi và retry.
5. **Bucket → Repository:** branch, file search, file list và commits.
6. **Fullstack → Preview API:** các observation độc lập, progress và xác nhận Stop.
7. **AppForge → Northstar app → Publish metadata:** editor reference theo field và phạm vi kết quả.
8. Chuyển phone width và dark theme để duyệt lại các màn chính.

Đây là simulation: key/record/API/provider đều không thật. Dữ liệu và thay đổi chỉ ở memory; reload đưa về sample state. Tạo project trong demo thêm một draft vào list, không tạo resource trên dịch vụ. Các draft mới chưa có trang chi tiết riêng; link của chúng về product index. File preview là nội dung mẫu, không đọc dữ liệu repository thật.

## Những thay đổi đáng duyệt so với v1

| Phần | V2 cụ thể | Vì sao |
|---|---|---|
| Hình ảnh landing | Headline tập trung, type scale lớn, một product preview có nội dung, product chapters | Làm rõ câu chuyện trước khi giới thiệu hệ thống |
| Review UI | Launcher nhỏ, mở khi cần | Không chiếm một hàng lớn trên mọi màn như v1 |
| Workspace | Continue shortcuts, attention rows, resource list, contextual usage | Ưu tiên tìm và tiếp tục việc đang làm |
| Find & Starred | Tìm nhanh, keyboard shortcut, sidebar favorites, list/grid | Hỗ trợ người dùng quay lại nhiều tài nguyên |
| Context | Breadcrumb tới product/resource; section có URL hash | Giảm mất phương hướng, hỗ trợ Back trong bản demo |
| Repository | Code/Commits/Activity, branch và file search | Cấu trúc quen với developer thay vì chỉ một dialog hướng dẫn |
| Site detail | Active content nổi bật; r19 có release-detail riêng | Đọc nhanh bản đang phục vụ và nguyên nhân thất bại |
| Publish | Trang ba bước với Site context bên cạnh | Có không gian review; lỗi giữ source/label và active content |
| AppForge | Reference editor nhiều dòng, field labels và review | Giảm việc viết raw JSON và hiểu schema trước |
| Fullstack | Chain/lease/application/endpoint + progress columns | Quan sát lifecycle mà không đồng nhất desired với ready |
| Usage | Measurement không kèm quota thương mại bịa | Không biến số mẫu thành một cam kết plan |

Bằng chứng và vai trò của từng reference được ghi trong [Reference → Design](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/reference-to-design.md>). V2 là tổng hợp pattern phù hợp với Permahub, không sao chép một giao diện hoàn chỉnh.

## 1. Hướng thị giác

V2 tiếp tục palette green-gray/lime trong [design tokens](</home/bernieweb3/projects/permahub/design-tokens.css>), giữ text wordmark `permahub.` và dấu `p/`. Không dùng asset, logo, hình sản phẩm hoặc font độc quyền từ các reference.

Các thay đổi bố cục/token dưới đây là **đề xuất riêng cho v2**, chưa cập nhật tokens của sản phẩm:

| Vai trò | Quyết định v2 |
|---|---|
| Base colors | Background `#f7f9f6`, surface trắng, text `#19211b`, muted `#526055`; dark tiếp tục bộ màu đã có |
| Primary action | Lime `#d2ef9b` trên nền product; CTA landing dùng ink cho trọng tâm rõ |
| Focus/links | Existing green link/focus role; focus outline rõ trên control |
| Divider | Light divider đề xuất `#d7dfd3`; essential control edge vẫn `#6b796b` |
| Typography | Inter/system fallback; mono chỉ cho code, path, identifiers và chapter labels |
| Marketing title | Fluid display, khoảng 56–104px desktop; phone khoảng 48–72px theo width |
| App title | 36px desktop, 30px compact; line-height 1.15, không dùng display marketing trong app |
| Text | App body 14px/1.5, field 16px, utility 12px |
| Radius | Control 6px đề xuất; panel 8px; hero/dialog 12px |
| Shell | Sidebar 232px đề xuất; desktop gutter 36px; compact 24/16px |
| Density | Rows có đủ chỗ cho multi-line name/status; 44px touch target là mục tiêu thiết kế |

Các panel có vai trò khác nhau: active-content summary có ưu tiên, history là rows, technical evidence mở trong details. Không thêm decorative analytics hoặc fake traffic/uptime.

## 2. Cấu trúc và phạm vi

Giữ bốn product destinations: Bucket (Git included), Static Sites, Fullstack và AppForge. Settings/Usage/Activity ở cấp workspace; identity là context authorization, không phải provider wallet.

Header có breadcrumb và Find. Sidebar có workspace selector, products, workspace destinations và Starred. V2 có một workspace minh hoạ; không giả lập việc đổi permission hoặc membership đang hoạt động.

**Điều hướng demo:** URL hash cho resource sections như `#site/address`, `#repo/commits`, `#bucket/generations`. Chúng giúp duyệt và thử browser Back trong prototype, không phải backend route đã triển khai. Khi đưa vào app, tiếp tục route grammar workspace/resource đã ghi trong [thiết kế nền:87](</home/bernieweb3/projects/permahub/design.md:87>).

Public legacy owner reads phải giữ một entry độc lập, không buộc private identity mới được đọc. Prototype chỉ mô tả public Git trong sample repository và ghi rõ transport semantics; **chưa dựng public owner explorer hoàn chỉnh**. Không xoá legacy records hay thay authority do redesign. FlashNS không quay lại thành một product destination mới.

## 3. Flow và yêu cầu tương tác

### Connect identity

Load local identity → unlock locally → signed identity lookup → chọn account/workspace hoặc explicit setup nếu chưa có account → Overview.

Prototype dùng demo identity để không đọc private key thật. Product implementation vẫn giữ memory-only signing model; không lưu private key/passphrase vào URL/localStorage. Key thêm sau có assigned IDs trong Advanced; không hứa auto-discovery nếu API không hỗ trợ. Environment thuộc installation, không biến Production control plane thành lựa chọn Mainnet.

### Create project

Chọn việc cần làm → form product-specific có workspace/name → xem tác động và blocker → tạo project/resource metadata → xem draft.

Tên mẫu dùng slug đơn giản để minh hoạ validation; implementation phải dùng đúng contract của từng product, không tự áp một grammar chung chỉ từ prototype. Product-level blocker xuất hiện trước khi người dùng cấu hình nhiều bước. Draft không mang nhãn Published/Running.

### Publish release

1. **Content:** chọn existing verified generation, xem asset count/size/checked time. New local folder upload hiện blocked; đưa lý do trước, không cung cấp command không hoạt động như một fallback.
2. **Release:** label, channel, entrypoint và thông tin content đã chọn. Version/concurrency do client xử lý theo contract, không yêu cầu user gõ số thủ công.
3. **Review:** Site/channel, source, hành động, active release và public consequence.
4. **Execution/result:** request accepted khác content verified, khác active pointer, khác routing/TLS. Giữ operation identity và evidence riêng cho từng bước.

Prototype có failure/retry và cập nhật demo active release r20 sau success; không có upload thật. Retry chỉ mô phỏng cùng một operation; production phải query unknown outcome trước khi gửi intent mới và giữ idempotency identity theo contract.

Sau failure, label/content giữ nguyên, active release không bị thay. Error nhận focus, có mô tả cách phục hồi. Back không xoá safe form values; cancellation/leave-draft policy cần hoàn thiện khi nối API và có operation đang chạy.

### Repository

Owner/workspace context → branch → file list/search → file/README → commits. Git thuộc Bucket. Clone URL có full value và Copy/fallback. Current prototype dùng owner placeholder, không giả làm một remote thật có thể clone.

Requested private metadata không tương đương private transport. Nội dung mẫu ghi rõ public legacy Git; rollout phải xác minh visibility enforcement trước khi cho người dùng tin rằng code riêng tư.

### Preview

Requested → provider observation → application ready là progress để đọc, không phải Kanban có thể kéo thả. Desired state tách observation. Chain, lease, app readiness và endpoint có từng timestamp/source khi backend cung cấp; unknown không là success.

Stop Preview: safe initial focus, nêu service/revision/network, termination không resume; accepted request chưa phải confirmed closure hay settlement. Giữ record/activity tới khi có bằng chứng.

Hai đường source build và prebuilt OCI đều thuộc thiết kế nền. Prototype v2 **chưa dựng source-build/configuration wizard đầy đủ**, chưa có runtime logs/secrets transport. Không dùng việc preview có UI để tuyên bố builder/provider sẵn sàng.

### AppForge

Metadata → artifact references theo field → validation → immutable metadata review → publish → reference verification/backup observation.

Editor demo kiểm tra required path/reference, SHA-256 và byte size; chưa thay thế toàn bộ server schema. Thêm dòng giữ giá trị cũ. Metadata recorded không tự trở thành bytes verified hoặc complete binary backup. Free vẫn không có binary/media uploader độc lập.

### Find, search và Starred

- Find tìm resource/product/page trong sample workspace; ⌘/Ctrl K và `/` hỗ trợ mở, không chiếm shortcut khi đang gõ field cho `/`.
- Query và results ở cùng modal; Escape trả focus. Kết quả là button điều hướng, không giả ARIA listbox cho các control chưa có contract đó.
- Resource list có search/filter/no-results/Clear filters; list/grid giữ cùng tập kết quả.
- Starred là viewer preference đề xuất. Product implementation cần quyết định persistence, scope và không để favorites lộ resource ngoài quyền. Prototype chỉ giữ memory.

## 4. Responsive và accessibility

- Desktop ≥1200px: sidebar cố định, content có gutter và độ rộng giới hạn; rail chỉ dùng khi đủ chỗ.
- 701–1199px: navigation dùng dialog có nhãn; 768/1024 được kiểm tra. Dưới 900px rail xuống sau phần chính.
- ≤700px: one-column, header gọn, primary action wrap; resource row thành name → status → time → action. Grid view một cột; progress columns xếp dọc.
- 320px: không che overflow bằng CSS; file list ưu tiên tên và thời điểm, commit message ở detail/desktop. Table/log hai chiều thực sự chỉ scroll trong vùng có nhãn.
- Form labels liên kết input; help/error có relationship; focus đi vào field lỗi hoặc summary. Safe values được giữ; secrets không autosave.
- Native dialogs có modal focus containment, Escape và restore focus. Destructive dialog ưu tiên hành động an toàn.
- Resource sections dùng link và aria-current; không dùng ARIA tabs cho route navigation.
- Status có icon/label; màu không là tín hiệu duy nhất. Target 44px của thiết kế không được gọi là minimum bắt buộc của WCAG AA.
- Contrast yêu cầu chữ thường ≥4.5:1, chữ lớn ≥3:1 và essential non-text ≥3:1 theo đúng ngoại lệ. Full conformance chưa được kiểm toán.
- Không có motion cần để hiểu UI; tôn trọng reduced motion. System theme thuộc scope implementation; prototype có Light/Dark để review.

## 5. Trạng thái đã thể hiện và các phần còn mở

| Vấn đề | V2 đã thể hiện | Cần hoàn thiện khi triển khai |
|---|---|---|
| Empty workspace | Không resume/attention giả, một CTA tạo project | Empty state từng scope dựa dữ liệu backend |
| Search/filter | No-results, clear, kết quả giữ scope | Pagination và quy mô dữ liệu thật |
| Network error | List error + retry, giữ filter | Timeout/unknown write outcome với operation history |
| Form validation | Create name, release label, reference summary | Field-level server errors, all schema cases, permission conflicts |
| Publication | Content → release → review, failure/retry, active history | Provider readback, version conflict, idempotency và cancellation thật |
| Provider unknown | Last-known observation, progress blocked | Live refresh/source/observed time cho từng dimension |
| Stop request | Safe confirmation, closure not confirmed | Confirmed chain closure/settlement và retry theo API |
| Metadata/reference | Manifest save khác reference availability | Full artifact type schemas và backup evidence |
| Identity | Demo connect + memory explanation | Encrypted key import/recovery workflow thật |

Các badge, số measurements, tên project, thời gian và request IDs đều là sample. Không có quota mẫu được duyệt; không có user research hoặc metric tăng trưởng bị suy ra từ prototype.

## 6. Tiêu chí duyệt và acceptance sau triển khai

Bạn đang duyệt **hướng hình ảnh, hierarchy, information architecture và interaction flow**. Không phải duyệt tăng quota, bỏ guard, Mainnet, thay storage/provider hoặc deploy.

Điều kiện để đưa từng phần vào app:

1. Mọi link/action thuộc đúng workspace/resource; Back/permalink khôi phục vị trí sau reauthorization; không đưa bí mật vào route.
2. Tác vụ thông thường không bắt gõ raw ID/version/JSON nếu UI có thể chọn record phù hợp.
3. Field invalid có thông báo gần field và focus hợp lý; lỗi mạng không xoá safe values.
4. Unknown không được thành healthy; metadata completion không được thành upload/deploy success.
5. Publish failure giữ active pointer; retry không vô tình tạo operation trùng.
6. Bốn sản phẩm vẫn có đường dùng rõ; capabilities chưa sẵn sàng hiển thị blocker có lý do trước submit.
7. Kiểm tra browser/mobile, 320px reflow, text resize/spacing, keyboard, screen reader và error paths trên application thật.
8. Giữ Astro/TypeScript và component/tokens đang có; không cần thêm framework, icon dependency hay server chỉ để tái tạo prototype.

## 7. Kết quả kiểm tra trên prototype

Kết quả đầy đủ được lưu trong [biên bản browser](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/screens/verification.json>):

- **190 tổ hợp:** 19 màn/đường dẫn × 5 widths (320, 390, 768, 1024, 1440) × 2 themes; không horizontal document overflow trong ma trận đã thử.
- **23 kiểm tra/nhóm kiểm tra:** quick find/keyboard, search/filter, list/grid, Starred, empty/loading/error/retry, onboarding demo, tạo draft với validation, repository search/file preview, section links/Back, publish lỗi giữ dữ liệu/retry/history, provider unknown, safe Stop, reference editor và menu mobile.
- Bốn màn chính có kiểm tra root text size 200%; Site có text-spacing override. Các kiểm tra này đo geometry, không khẳng định đã loại trừ mọi clipping/overlap trong ảnh.
- Không JavaScript page error hoặc HTTP request từ prototype trong những luồng đã chạy.
- Chưa kiểm tra VoiceOver/NVDA, touch device thật, browser khác hoặc end-to-end API/provider. Không có pixel-level visual inspection do giới hạn công cụ đọc ảnh.

## 8. Bàn giao

- [Prototype v2 độc lập](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/permahub-v2.html>).
- [Reference → Design và so sánh v1/v2](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/reference-to-design.md>).
- [Kết quả kiểm tra browser](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/screens/verification.json>).
- [Prototype v1 được giữ nguyên](</home/bernieweb3/projects/permahub/design-review/2026-12-07/prototype/permahub-redesign.html>).

Các màn workspace trong prototype độc lập tiếp tục là simulation. Riêng Documentation đã có [implementation và biên bản kiểm tra v2](./docs-v2.md); hướng dẫn deploy riêng nằm ở [Docs Cloudflare deployment](../../DOCS-CLOUDFLARE-DEPLOYMENT.md). Chưa thực hiện deploy Cloudflare trong lượt cập nhật docs. Các giới hạn về authenticated references, screen reader và provider thật của prototype workspace vẫn giữ nguyên.
