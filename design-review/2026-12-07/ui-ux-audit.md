# Permahub — Rà soát UI/UX và đề xuất ưu tiên

**Ngày:** 07/12/2026 · **Trạng thái:** bản đề xuất để duyệt, chưa áp dụng vào sản phẩm.\
**Phương pháp:** UI/UX Expert · mã nguồn + Chromium trên bản beta + các tình huống có API giả lập được đánh dấu riêng.\
**Mốc mã:** `f6dc211` và working tree đang có thay đổi backend của người dùng. Các thay đổi đó được giữ nguyên.

Đánh giá chính: **Permahub đang đưa mô hình lệnh và dữ liệu nội bộ ra trước nhiệm vụ của người sử dụng.** Người dùng phải hiểu identity/account/workspace/project/resource, generation/release/channel và version trước khi có kết quả hữu ích. Màu xanh và nền trung tính đã có cơ sở tốt; thay màu hoặc thêm card không giải quyết được phần lớn các trở ngại này.

Phương án đề xuất là **workspace rõ việc, rõ trạng thái**: kết nối theo từng bước, điều hướng nhất quán, danh sách tài nguyên dễ quét, hành động nằm cạnh tài nguyên, thiết lập nâng cao được mở khi cần. Các giới hạn hiện có của storage/build/compute phải được trình bày trước bước cam kết.

## Tài liệu để duyệt

- [Prototype tương tác độc lập](</home/bernieweb3/projects/permahub/design-review/2026-12-07/prototype/permahub-redesign.html>) — 12 màn hình, light/dark, trạng thái danh sách và các luồng minh hoạ.
- [Đặc tả thiết kế và handoff](</home/bernieweb3/projects/permahub/design-review/2026-12-07/design-spec.md>) — cấu trúc màn, flow, responsive, trạng thái, copy và tiêu chí nghiệm thu.
- [Workspace mới — desktop](</home/bernieweb3/projects/permahub/design-review/2026-12-07/prototype/screens/overview-desktop.png>), [mobile](</home/bernieweb3/projects/permahub/design-review/2026-12-07/prototype/screens/overview-mobile.png>).
- [Chi tiết Site mới](</home/bernieweb3/projects/permahub/design-review/2026-12-07/prototype/screens/site-desktop.png>) và [bước duyệt publish](</home/bernieweb3/projects/permahub/design-review/2026-12-07/prototype/screens/publish-review-desktop.png>).

## 1. Phạm vi và độ chắc chắn

Đối tượng suy ra từ sản phẩm: developer quản lý code, nội dung, website và Preview. Hành trình ưu tiên là hiểu sản phẩm → kết nối identity → chọn/tạo project → tạo resource → chuẩn bị và kiểm tra release → kích hoạt → xem kết quả hoặc phục hồi lỗi. Chưa có phỏng vấn hay analytics để xác định tỷ lệ người mới, tần suất sử dụng từng sản phẩm hoặc tác động tới chuyển đổi.

Đã truy cập bản beta tại [landing](https://permahub-beta.hackonteam.workers.dev/) và [dashboard](https://permahub-dashboard-beta.hackonteam.workers.dev/), theo các địa chỉ được ghi trong [hồ sơ beta](</home/bernieweb3/projects/permahub/BETA-DEPLOYMENT.md:5>). Không đánh đồng beta với production.

Các loại bằng chứng dùng trong báo cáo:

| Ký hiệu | Có thể kết luận | Giới hạn |
|---|---|---|
| **RUN** | Nội dung DOM, CSS tính toán, toạ độ bố cục, thao tác bàn phím đã chạy trên beta | Chỉ các màn và trạng thái được kiểm tra |
| **FIXTURE** | Hành vi frontend thật khi nhận dữ liệu kiểm soát qua API được chặn trong trình duyệt | Không xác minh backend, provider hay tài khoản thật |
| **CODE** | Cấu trúc component, điều kiện, handler và nhãn có trong mã | Không tự chứng minh mọi trạng thái triển khai thực tế |
| **HYPOTHESIS** | Rủi ro cần nghiên cứu hoặc thử với người dùng | Không phải lỗi đã xác nhận |

**Giới hạn thị giác:** đã tạo ảnh chụp bằng Chromium nhưng công cụ đọc ảnh của phiên không hỗ trợ đầu vào ảnh. Không có tuyên bố đã xem xét pixel của ảnh. Các nhận xét về typography/bố cục dựa trên CSS, DOM và số đo hiển thị; đánh giá thẩm mỹ cuối cùng cần bạn xem ảnh/prototype. Không có chứng nhận WCAG hoặc kiểm tra screen reader toàn diện.

Dữ liệu thô: [quan sát browser](</home/bernieweb3/projects/permahub/design-review/2026-12-07/evidence/review-observations.json>) và [đo tương phản](</home/bernieweb3/projects/permahub/design-review/2026-12-07/evidence/contrast.json>). Các API của tình huống đăng nhập giả lập đều bị chặn tại browser. Không tạo account, không đọc key cá nhân, không publish hay gọi provider.

## 2. Những vấn đề cần ưu tiên

P1: hành trình chính bị chặn và không có đường đi thông thường hợp lý. P2: nhầm lẫn hoặc ma sát đáng kể nhưng còn cách đi tiếp. Không xác lập P0 từ bằng chứng UI/UX trong đợt này.

| ID | Mức | Vấn đề | Tác động chính |
|---|---|---|---|
| UX-01 | P1 | Lệnh publish thư mục được quảng bá nhưng mã chặn đường upload mới | Người dùng không đạt được kết quả đã được hứa |
| UX-02 | P2 | Landing và dashboard kể hai câu chuyện sản phẩm khác nhau | Khó hiểu Permahub thực sự cung cấp gì |
| UX-03 | P2 | Kết nối tài khoản chiếm phần đầu của mọi màn | Thao tác chính bị đẩy xuống; người mới gặp khái niệm nội bộ quá sớm |
| UX-04 | P2 | Chuyển sản phẩm không giải quyết project không khớp | Nút bị khoá dù đã kết nối đúng tài khoản |
| UX-05 | P2 | Các tác vụ bị chia thành nhiều form lệnh, yêu cầu JSON/ID/version | Phải tự điều phối quy trình và tránh lỗi kỹ thuật |
| UX-06 | P2 | Lỗi nhập liệu có thể nằm ngoài viewport, chưa gắn vào field | Khó biết submit thất bại và phải sửa ở đâu |
| UX-07 | P2 | Monitor gọi desired running là running, kèm quota ghi cứng | Có thể hiểu sai readiness và giới hạn được áp dụng |
| UX-08 | P2 | Lịch sử hiển thị DTO/đường query thay cho thông tin ra quyết định | Khó tìm bản đang active, việc cần làm và hành động phục hồi |
| UX-09 | P2 | Overview chủ yếu là catalog sản phẩm | Không trả lời nhanh việc nào cần chú ý hôm nay |
| UX-10 | P2 | Route chỉ tới destination, thiếu điểm đến cụ thể cho resource | Khó quay lại, chia sẻ hoặc khôi phục đúng ngữ cảnh |
| UX-11 | P2 | Chữ phụ quá nhỏ, một số cặp màu thiếu tương phản | Nội dung và giới hạn quan trọng khó đọc |

### UX-01 — Publish thư mục mới là một ngõ cụt được quảng bá

**Vị trí và bằng chứng — RUN + CODE.** Landing beta hiển thị “Ship a site” và ví dụ `permahub deploy ./dist --project my-site`. Nội dung nguồn nằm trong [landing:73](</home/bernieweb3/projects/permahub/apps/landing/src/pages/index.astro:73>) và [quickstart trên landing:191](</home/bernieweb3/projects/permahub/apps/landing/src/pages/index.astro:191>). Tuy nhiên [upload:55](</home/bernieweb3/projects/permahub/packages/cli/src/upload.ts:55>) ném `NATIVE_ACTIVATION_UNAVAILABLE` cho Module Deploy trước khi upload. [Docs hiện tại:181](</home/bernieweb3/projects/permahub/apps/landing/src/pages/docs.astro:181>) cũng ghi rõ blocker này.

**Tác động / P1.** Với developer mang một thư mục build mới đến, kết quả được quảng bá bị chặn. Đăng ký các reference đã có bằng JSON không phải cách thay thế thông thường cho upload thư mục. Đây vừa là giới hạn sản phẩm vừa là lỗi kỳ vọng của UX; CSS không thể sửa phần thực thi còn thiếu.

**Đề xuất.** Đồng bộ landing/quickstart với khả năng hiện có. Trong flow Site, hiển thị đường dùng generation đã được xác minh và lý do thiếu khả năng upload mới. Chỉ mở upload/publish end-to-end khi pipeline native publication → verification → activation đã có bằng chứng hoạt động. Không bỏ guard để làm UI trông như đã xong.

**Điều kiện đạt.** Người mới biết trước khi cấu hình rằng local-folder publish đang bị chặn. Khi được bật trong tương lai, thử một Site mới với nội dung không nhạy cảm, xác minh asset, active pointer và đúng nội dung ở địa chỉ phục vụ. Trong lỗi, release đang active không đổi.

**Xác minh:** blocker được xác lập từ mã và docs; không chạy publish trên dịch vụ thật.

### UX-02 — Landing và workspace không thống nhất về sản phẩm

**Vị trí và bằng chứng — RUN + CODE.** Landing tập trung FlashNS, ArDrive Turbo và “permanent by default”; dashboard hiển thị Bucket, Static Sites, Fullstack, AppForge với Irys Devnet/Sandbox. Đối chiếu [landing:29](</home/bernieweb3/projects/permahub/apps/landing/src/pages/index.astro:29>), [landing:89](</home/bernieweb3/projects/permahub/apps/landing/src/pages/index.astro:89>), [catalog dashboard:20](</home/bernieweb3/projects/permahub/apps/web/src/components/Dashboard.astro:20>) và [định hướng đã ghi:9](</home/bernieweb3/projects/permahub/design.md:9>). [Ảnh landing beta](</home/bernieweb3/projects/permahub/design-review/2026-12-07/evidence/landing-desktop.png>) và [Overview beta](</home/bernieweb3/projects/permahub/design-review/2026-12-07/evidence/overview-desktop.png>) được cung cấp để đối chiếu.

**Tác động / P2.** Người dùng phải tự nối hai phiên bản khái niệm; kỳ vọng “permanent” không phản ánh đầy đủ chính sách renewable Free. Các records legacy lại nằm cùng khu vực với flow mới.

**Đề xuất.** Cùng một bộ tên bốn sản phẩm trên landing, docs và shell; mô tả bằng việc người dùng làm được. FlashNS/legacy public reads giữ ở khu vực compatibility rõ ràng. Binding thuộc Site. Không diễn giải renewal policy là lưu trữ mãi mãi được bảo đảm.

**Điều kiện đạt.** Đi từ landing vào dashboard không phải học lại tên sản phẩm; mọi entrypoint dùng cùng thông điệp về Devnet/Preview và giới hạn hiện có. Link legacy vẫn truy cập được mà không buộc kết nối private identity.

**Xác minh:** nội dung beta và mã; mức gây nhầm lẫn thực tế cần thử với người mới.

### UX-03 — Form kết nối lấn át nhiệm vụ trên mọi trang

**Vị trí và bằng chứng — RUN + CODE.** [Dashboard:12](</home/bernieweb3/projects/permahub/apps/web/src/components/Dashboard.astro:12>) đặt cùng khối kết nối trước nội dung mọi destination. [Workspace controls:6](</home/bernieweb3/projects/permahub/apps/web/src/components/WorkspaceControls.astro:6>) đưa Account ID, Key ID và API signing environment ra sớm. **ID đã được tự điền sau khi load key gốc** trong [workspace controller:197](</home/bernieweb3/projects/permahub/apps/web/src/scripts/workspace.ts:197>); vấn đề là cách trình bày, không phải mọi người đều phải gõ ID.

Số đo beta, trạng thái chưa kết nối: Site workspace bắt đầu tại **y=843px ở 1440×1000** và **y=1134px ở 320×800**; Fullstack workspace tại y=902px trên desktop. [Ảnh Site 320px](</home/bernieweb3/projects/permahub/design-review/2026-12-07/evidence/sites-320.png>) và [số đo](</home/bernieweb3/projects/permahub/design-review/2026-12-07/evidence/review-observations.json>) ghi lại trạng thái này.

**Tác động / P2.** Trang nói về tài khoản trước khi giúp người dùng làm việc với Site/Bucket. Trên điện thoại, người dùng cuộn qua hơn một màn mới tới đầu khu vực tác vụ.

**Đề xuất.** Một flow Connect identity riêng; sau đó shell chỉ giữ workspace context và trạng thái identity gọn. Thiết lập ID cho key thêm sau nằm trong Advanced; environment lấy từ installation configuration, không buộc người dùng thông thường lựa chọn.

**Điều kiện đạt.** Sau khi kết nối, heading, ngữ cảnh và CTA tạo resource xuất hiện ở đầu màn. Người có key gốc không phải hiểu ID để tiếp tục. Reload vẫn yêu cầu nạp lại key theo mô hình bảo mật hiện có; không lưu private key để giảm một bước UX.

**Xác minh:** browser đo trực tiếp, cộng cấu trúc mã.

### UX-04 — Project không khớp biến điều hướng thành trạng thái bị khoá

**Vị trí và bằng chứng — FIXTURE + CODE.** Khi chọn project Fullstack rồi chuyển sang Static Sites, project vẫn là Fullstack, lời nhắc là “select a sites project above”, và Create Site disabled. Bằng chứng trong [observations:3259](</home/bernieweb3/projects/permahub/design-review/2026-12-07/evidence/review-observations.json:3259>); logic ở [product scope:107](</home/bernieweb3/projects/permahub/apps/web/src/scripts/products.ts:107>) và [disabled controls:112](</home/bernieweb3/projects/permahub/apps/web/src/scripts/products.ts:112>).

**Tác động / P2.** Người đã kết nối có thể tưởng sản phẩm không hoạt động. Cách phục hồi nằm ở một selector xa tác vụ.

**Đề xuất.** Product index liệt kê tài nguyên thuộc đúng sản phẩm trong workspace. Khi thao tác cần project, picker chỉ hiện project phù hợp, có “Create a Static Sites project”. Nhớ lựa chọn an toàn theo từng sản phẩm nếu phù hợp; luôn hiện rõ context, không tự mutate một project khác.

**Điều kiện đạt.** Chuyển giữa bốn sản phẩm có đường đi rõ ràng ngay cạnh tác vụ, kể cả khi chưa có project đúng loại. Thay workspace không rò dữ liệu hay dùng request thuộc scope cũ.

**Xác minh:** hành vi frontend được tái hiện bằng API fixture; không tạo project thật.

### UX-05 — Người dùng phải tự ghép chuỗi lệnh để hoàn thành một việc

**Vị trí và bằng chứng — CODE, cấu trúc được render trong FIXTURE.** [Product forms:17](</home/bernieweb3/projects/permahub/apps/web/src/components/ProductWorkspace.astro:17>) yêu cầu JSON references; [Site forms:23](</home/bernieweb3/projects/permahub/apps/web/src/components/ProductWorkspace.astro:23>) yêu cầu generation/release ID và expected channel version. [Build forms:9](</home/bernieweb3/projects/permahub/apps/web/src/components/BuildWorkflow.astro:9>) yêu cầu digest/configuration JSON và các bước rời nhau. Đã có trợ giúp “Use this release/generation/workload” ở [record selection:285](</home/bernieweb3/projects/permahub/apps/web/src/scripts/products.ts:285>), nhưng không tạo thành một flow có thứ tự.

**Tác động / P2.** Developer phải giữ quan hệ giữa nhiều ID và tự biết bước tiếp theo. Đây là việc hệ thống có thể hỗ trợ; không phải mức hiểu biết hợp lý cần có để publish một release.

**Đề xuất.** Wizard theo tác vụ, chọn đối tượng có tên/trạng thái; concurrency version do client lấy và kiểm tra lại. References dùng editor theo field, thêm dòng, validate path/digest/size. Raw JSON vẫn có thể ở Advanced. Giữ API boundaries và authorization thật.

**Điều kiện đạt.** Luồng thông thường từ Site tới release không yêu cầu gõ ID/version/JSON. Nếu version conflict, giữ dữ liệu an toàn, hiển thị thay đổi và yêu cầu review lại thay vì âm thầm ghi đè.

**Xác minh:** từ mã và cấu trúc frontend; chưa có đo task completion với người dùng.

### UX-06 — Phản hồi lỗi không ở nơi người dùng đang thao tác

**Vị trí và bằng chứng — FIXTURE + CODE.** Trong generation form của Site, nhập `invalid JSON` rồi submit: focus còn ở nút submit, field không có `aria-invalid`, lỗi “Enter a nonempty valid JSON array for contents.” nằm ngoài viewport. [Observations:3265](</home/bernieweb3/projects/permahub/design-review/2026-12-07/evidence/review-observations.json:3265>) ghi `errorInViewport: false`; [ảnh viewport lỗi](</home/bernieweb3/projects/permahub/design-review/2026-12-07/evidence/fixture-json-validation.png>) ghi lại trạng thái. Handler ở [products:338](</home/bernieweb3/projects/permahub/apps/web/src/scripts/products.ts:338>) và [feedback catch:528](</home/bernieweb3/projects/permahub/apps/web/src/scripts/products.ts:528>). Live region đã tồn tại; đây không phải nhận định rằng hoàn toàn thiếu feedback.

**Tác động / P2.** Người dùng có thể không thấy nguyên nhân submit không thành công. Người dùng bàn phím thiếu liên kết trực tiếp từ thông báo tới field phải sửa.

**Đề xuất.** Error summary gần đầu form/step, focus vào summary khi lỗi; summary link tới field. Lỗi cụ thể ở field qua `aria-describedby`, trạng thái invalid, dữ liệu giữ nguyên. Lỗi mạng có Retry phù hợp, mã/request ID ở details.

**Điều kiện đạt.** Lỗi nhìn thấy hoặc nhận focus hợp lý mà không phải tự tìm cuối panel; đi từ thông báo tới đúng field bằng bàn phím. Screen reader phải được kiểm tra riêng.

**Xác minh:** frontend fixture; chưa thử assistive technology.

### UX-07 — “Running” không dựa vào trạng thái runtime quan sát được

**Vị trí và bằng chứng — FIXTURE + CODE.** [Monitor:48](</home/bernieweb3/projects/permahub/apps/web/src/scripts/products.ts:48>) đếm `desired_state === 'running'` rồi gắn nhãn “running”. Fixture có runtime/chain/lease unknown nhưng hiển thị **“1 running · 0 ready · 1 reconciling/unknown”**, trong [observations:3255](</home/bernieweb3/projects/permahub/design-review/2026-12-07/evidence/review-observations.json:3255>). Cùng monitor có câu quota 5 AKT và TTL 7 ngày ghi cứng tại dòng 59.

**Tác động / P2.** Tóm tắt tạo tín hiệu an tâm mạnh hơn bằng chứng. Nếu policy thay đổi hoặc không được cấu hình, dòng quota ghi cứng có thể không phản ánh entitlement đang áp dụng. Chưa xác minh policy thực tế của từng account.

**Đề xuất.** Tách Desired / Chain / Lease / Application / Endpoint, kèm observed time và nguồn. Unknown là neutral. Quota lấy từ policy thực tế; thiếu policy ghi “Not configured”, không dùng số mẫu như giới hạn thật.

**Điều kiện đạt.** Dữ liệu unknown không làm tăng số application running/ready. Hiển thị được last known state khi provider mất kết nối. Stop accepted không được đổi thành closed nếu chưa có observation.

**Xác minh:** logic và frontend fixture; không thử provider thực.

### UX-08 — Evidence là một dump dữ liệu hơn là một khu vực ra quyết định

**Vị trí và bằng chứng — CODE + FIXTURE.** [History renderer:205](</home/bernieweb3/projects/permahub/apps/web/src/scripts/products.ts:205>) dùng đường query làm heading và duyệt toàn bộ `Object.entries(row)` thành definition list; trang kế tiếp dùng JSON. [Build history:63](</home/bernieweb3/projects/permahub/apps/web/src/scripts/builds.ts:63>) cũng render JSON. [Ảnh fixture Site](</home/bernieweb3/projects/permahub/design-review/2026-12-07/evidence/fixture-sites.png>) cung cấp bản chụp để đối chiếu.

**Tác động / P2.** Người dùng phải đọc schema để tìm active release, thời điểm xác minh, nguyên nhân lỗi và bước phục hồi. Dữ liệu có thật nhưng chưa được biên tập theo nhiệm vụ.

**Đề xuất.** Hàng có tên/revision → trạng thái có ý nghĩa → thời điểm → hành động. Chi tiết release có timeline, asset verification và pointer hiện hành. ID/provider receipt/JSON ở Technical details, vẫn copy được.

**Điều kiện đạt.** Từ trang chi tiết, xác định được release nào active, lỗi nào đang cần xử lý và hành động tiếp theo mà không mở raw JSON. Mọi nhãn “verified” ghi rõ phạm vi kiểm tra.

**Xác minh:** frontend và mã; dễ hiểu tới mức nào cần usability test.

### UX-09 — Overview chưa ưu tiên việc phải làm

**Vị trí và bằng chứng — RUN + CODE.** [Overview:20](</home/bernieweb3/projects/permahub/apps/web/src/components/Dashboard.astro:20>) là danh sách giới thiệu bốn product surfaces rồi project metadata; chưa tổng hợp attention/recent activity/usage tại đây. [Ý định operational queue:119](</home/bernieweb3/projects/permahub/design.md:119>) đã được ghi trong thiết kế cũ nhưng chưa thể hiện ở màn này.

**Tác động / P2.** Một điểm đến tên Overview không giúp biết ngay thứ cần renewal, release mới lỗi hay provider đang mất observation; người dùng phải đi qua nhiều trang.

**Đề xuất.** Attention queue trước; tài nguyên đang có tiếp theo; activity và usage tách storage/compute. Workspace mới có một CTA tạo project và giải thích ngắn; không điền chart hoặc số usage giả vào sản phẩm.

**Điều kiện đạt.** Khi backend có các observation tương ứng, Overview đưa được việc cần hành động lên đầu và link đúng resource. Khi chưa có dữ liệu, hiển thị unknown/loading/error, không suy ra “mọi thứ ổn”.

**Xác minh:** nội dung beta và mã; không suy đoán số resource hoặc tình trạng tài khoản thật.

### UX-10 — Resource chưa có điểm đến ổn định trong điều hướng

**Vị trí và bằng chứng — CODE.** [Static route:4](</home/bernieweb3/projects/permahub/apps/web/src/pages/[destination].astro:4>) chỉ tạo destination; [navigation:29](</home/bernieweb3/projects/permahub/apps/web/src/scripts/navigation.ts:29>) chỉ đọc tên destination. [Resource selector handler:540](</home/bernieweb3/projects/permahub/apps/web/src/scripts/products.ts:540>) không cập nhật URL cho resource. Navigation có giữ owner query cho legacy, vì vậy không phải mọi context đều đã mất.

**Tác động / P2.** Bookmark/chia sẻ/quay lại không dẫn thẳng tới Site, release hoặc deployment đang xem. Việc phải nạp lại key khi reload là chủ đích; việc mất vị trí tài nguyên là vấn đề riêng có thể cải thiện.

**Đề xuất.** Resource/detail routes theo grammar workspace đã có trong [thiết kế:87](</home/bernieweb3/projects/permahub/design.md:87>); URL chỉ có ID không bí mật. Sau reauthorization khôi phục đúng trang, kiểm tra ownership lại. List có scoped search và filter rõ ràng.

**Điều kiện đạt.** Mở permalink sau đăng nhập về đúng resource/release; browser Back khôi phục scope đã chọn. Không lưu key, passphrase hoặc secret trong URL/storage.

**Xác minh:** suy luận từ nguồn; chưa thử toàn bộ back/forward cache, session resume hay cross-account deep links trên backend thật.

### UX-11 — Typography của landing giảm khả năng đọc

**Vị trí và bằng chứng — RUN computed CSS + CODE.** `.terminal-foot` là **8.32px** với tương phản **3.82:1**; `.pillar-meta` **8.32px / 3.67:1**; `.result-time` **9.76px / 3.78:1**. [Dữ liệu đo](</home/bernieweb3/projects/permahub/design-review/2026-12-07/evidence/contrast.json>) dùng màu chữ tính toán và nền đặc gần nhất trong DOM, không lấy màu từ pixel. Quy tắc nguồn ở [landing CSS:82](</home/bernieweb3/projects/permahub/apps/landing/src/styles/global.css:82>) và [footer terminal:102](</home/bernieweb3/projects/permahub/apps/landing/src/styles/global.css:102>).

**Tác động / P2.** Cả dòng giải thích “preview only — run commands locally” cũng bị trình bày rất nhỏ và dưới ngưỡng 4.5:1 của chữ thường theo SC 1.4.3. Không có quy tắc WCAG bắt buộc mọi chữ phải 12px; tăng utility text lên 12px là quyết định thiết kế, còn tương phản có ngưỡng đo được.

**Đề xuất.** Body/controls 14–16px, utility tối thiểu 12px trong thiết kế; dùng semantic muted token có tương phản phù hợp. Giảm các dòng uppercase cực nhỏ và phần trang trí không giúp quyết định. Nâng độ tương phản trước, rồi kiểm tra cả composition thật.

**Điều kiện đạt.** Cặp màu text bình thường ít nhất 4.5:1 và text lớn ít nhất 3:1 theo đúng ngoại lệ của tiêu chí. 200% text resize và text spacing không cắt nội dung/controls. Kiểm tra thêm trên các trạng thái hover/focus/disabled.

**Xác minh:** bốn mẫu màu được đo, không phải chứng nhận accessibility toàn landing.

## 3. Vì sao UI chưa tạo cảm giác đẹp và hiệu quả

Các kết luận dưới đây là **phân tích thiết kế từ cấu trúc/CSS và số đo**, không phải một nghiên cứu sở thích thị giác:

- **Trọng tâm đặt sai chỗ.** Heading sản phẩm dẫn vào form tài khoản rất lớn; CTA và tài nguyên không hình thành trung tâm rõ ràng của màn.
- **Ít lớp thông tin hữu ích.** Nhiều panel có cùng độ nổi, trong khi tên resource, trạng thái hiện tại và technical evidence chưa có thứ tự ưu tiên rõ.
- **Nhịp đọc không nhất quán.** Landing dùng nhiều utility text 8–11px và nội dung trang trí; dashboard dùng body 14px nhưng nhiều đoạn giải thích kỹ thuật dài. Hướng mới giữ phần hành động ngắn, chi tiết mở khi cần.
- **Nhận diện có hai hệ giá trị màu.** Landing dùng lime `#b8ff3b`, dashboard dùng accent `#d2ef9b`; branding/header/type cũng khác. Đây là cơ hội thống nhất, không phải khẳng định hai phong cách marketing/dashboard khác nhau luôn là lỗi. Màu đề xuất tiếp tục dùng palette đã có trong [tokens hiện hành](</home/bernieweb3/projects/permahub/design-tokens.css>).
- **Chưa có màn “sản phẩm của tôi” đủ rõ.** Các form lệnh chiếm ưu thế hơn resource index, release detail và activity timeline.

Không đề xuất gradient, glass, dashboard chart, animation hoặc dependency mới để tạo cảm giác được thiết kế. Thiết kế cần thể hiện rõ đối tượng, quan hệ và trạng thái trước.

## 4. Những phần hiện tại nên giữ

- Bốn product destinations đã tồn tại; không biến Fullstack/AppForge thành card “coming soon”.
- Semantic shell, skip link, focus outline và native dialogs đã có nền tảng tốt.
- Menu mobile beta đã thử Tab containment, Escape và trả focus: đạt trong tình huống đã thử, [bằng chứng:2719](</home/bernieweb3/projects/permahub/design-review/2026-12-07/evidence/review-observations.json:2719>).
- Các màn beta đã kiểm tra ở 320px không có horizontal page overflow; Overview ở 200% root font cũng không tràn ngang. Điều đó không xoá vấn đề cuộn dài hoặc xác lập mọi tiêu chí text resizing.
- Key được nạp vào memory; thông điệp accepted/metadata/provider verification đã cố phân biệt. Cải thiện trình bày thay vì bỏ các phân biệt này.
- Token palette light/dark, semantic statuses và quy tắc tránh hứa provider health cần được tái sử dụng.

## 5. Giả thuyết cần kiểm tra với người dùng

Chưa có dữ liệu để khẳng định các đề xuất sẽ tăng conversion hoặc giảm một tỷ lệ thời gian cụ thể. Nên thử các tác vụ sau với developer chưa dùng Permahub và developer đã biết identity model:

1. Sau landing, mô tả lại bốn sản phẩm và chọn nơi publish một static build.
2. Dùng key đã có để kết nối; phân biệt account chưa được tạo với account đã tồn tại.
3. Tìm release đang active, giải thích r19 thất bại có ảnh hưởng gì tới r18.
4. Từ runtime unknown, nói rõ có đủ căn cứ kết luận app đang chạy hay không.
5. Tìm cách phục hồi một lỗi verification hoặc publication mà không tạo thêm tác vụ không rõ trạng thái.

Ghi nhận điểm dừng, lựa chọn sai, thông tin phải tìm và khả năng tự phục hồi. Không dùng prototype success làm bằng chứng pipeline thật hoạt động.

## 6. Phạm vi bàn giao và bước tiếp theo

**Đã làm:** đọc frontend/component/controller/token/docs liên quan; truy cập beta; đo bố cục và tương phản; chạy tình huống frontend fixture; dựng prototype và đặc tả tách biệt.

**Chưa làm:** sửa source ứng dụng, deploy beta/production, migrate dữ liệu, mở policy/provider, publish website hoặc truy cập private account thật. Build ứng dụng không được chạy lại vì không có thay đổi trong ứng dụng; kiểm tra tập trung vào deliverable độc lập.

**Để duyệt thiết kế:** xem hướng thị giác, shell/IA, luồng kết nối và publish, cách hiển thị unknown/failed/blocked. Quota minh hoạ trong prototype không phải đề xuất thương mại hay quota được duyệt. Source-build configuration, reference editor đầy đủ, logs, secrets và mọi route backend thật vẫn cần handoff/implementation sau khi duyệt.

**Nếu thiết kế được duyệt:** triển khai từng phần trong stack Astro/TypeScript đang có, bắt đầu shell + onboarding + error placement; sau đó resource indexes/details và các flow có capability đã sẵn sàng. Các phần hạ tầng bị chặn có backlog và tiêu chí bật riêng. Thiết kế được duyệt không đồng nghĩa được phép bỏ guard hoặc tuyên bố provider-ready.
