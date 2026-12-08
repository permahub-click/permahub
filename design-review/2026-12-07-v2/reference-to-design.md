# Permahub v2 — Học từ tám reference, áp dụng có chọn lọc

**Ngày khảo sát: 07/12/2026 · Đề xuất để duyệt · Chưa áp dụng vào ứng dụng**

V2 giữ mô hình bốn sản phẩm và nhận diện xanh của Permahub, nhưng tổ chức lại cách bắt đầu, tìm tài nguyên, đọc lịch sử và kiểm tra kết quả. Mục tiêu là một sản phẩm quen thuộc với developer, có trọng tâm thị giác rõ và dễ tiếp tục công việc.

Không có dữ liệu để tuyên bố một pattern là “tốt nhất” cho mọi người dùng hoặc bảo đảm tăng conversion. Các pattern dưới đây được chọn vì phù hợp với nhiệm vụ và những vấn đề đã tìm thấy trong [audit Permahub](</home/bernieweb3/projects/permahub/design-review/2026-12-07/ui-ux-audit.md>).

## Cách nghiên cứu và giới hạn

Đã mở các trang công khai bằng Chromium, ghi nội dung DOM, tên control, vị trí bố cục và computed CSS. Ảnh desktop/mobile và một số section được lưu để người duyệt đối chiếu. Đã dùng tài liệu chính thức để kiểm tra các khái niệm khi không có quyền vào dashboard.

- **Observed public page:** nội dung, hierarchy và control hiện trên trang công khai.
- **Official guidance:** quy tắc được nhà cung cấp công bố; không đồng nghĩa đã quan sát một dashboard thực hiện đúng quy tắc đó.
- **Design interpretation:** cách chuyển pattern sang Permahub; đây là đề xuất cần duyệt và kiểm tra, không phải kết quả nghiên cứu người dùng.

Canva.com trả 403/challenge cả fetch và Chromium. Có thể đọc Canva Developers design guidelines, nhưng **không quan sát được trang Home/editor đã đăng nhập**. Cloudflare được khảo sát qua homepage và docs; không có authenticated dashboard. Trello qua public tour; không điều khiển board tài khoản thật. CommandOSS tải được nội dung nhưng ghi một lỗi của banner CookieYes; lỗi đó không được xem như đặc tính của thiết kế.

Công cụ đọc ảnh của phiên không hỗ trợ đầu vào hình ảnh. Vì vậy không tuyên bố đã đánh giá pixel hoặc độ đẹp của ảnh chụp. Các kết luận từ khảo sát dựa vào DOM/CSS/geometry, cùng nội dung tài liệu đã đọc. Không có chứng nhận accessibility cho reference hoặc prototype.

## 1. GitHub — Ngữ cảnh ổn định, thông tin có cấu trúc

**Nguồn đã xem:** [homepage](https://github.com/), [repository Astro](https://github.com/withastro/astro).

**Quan sát:** public repository có owner/repo context, “Repository navigation”, Code/Issues/Actions…, branch selector, latest commit, History và bảng Name / Last commit message / Last commit date. Có control “Search or jump to, type / to search” và “Go to file”. Đây là những bằng chứng trực tiếp từ trang công khai, không phải đánh giá workflow account riêng.

**Bài học áp dụng:**

- Breadcrumb luôn giữ workspace → product → resource.
- Trang Repository trong Bucket có Code / Commits / Activity, branch, file search, file list và README.
- Quick find tìm resource hoặc chuyển tới một màn; ⌘/Ctrl K là shortcut **đề xuất cho Permahub**, không khẳng định đây là shortcut đã thử trên reference.
- Starred giúp quay lại resource, nhưng chỉ là ưu tiên hiển thị của người xem; không ảnh hưởng quyền hoặc trạng thái tài nguyên.

**Không mang về:** fork/star popularity, social feed, issue tracker đầy đủ hoặc toolbar dày đặc không cần thiết cho Permahub. Dấu sao trong v2 là bookmark cá nhân, không phải tính năng mạng xã hội.

**Cách duyệt:** mở Repository, tìm README, xem file; mở Find và nhập “docs”, Enter tới đúng Site. Kiểm tra browser Back giữ đúng resource section.

## 2. Canva — Bắt đầu có hướng dẫn, field và search dễ hiểu

**Nguồn chính thức đã đọc:** [Design guidelines](https://www.canva.dev/docs/apps/design-guidelines/), [Empty states](https://www.canva.dev/docs/apps/design-guidelines/empty-states/), [Forms](https://www.canva.dev/docs/apps/design-guidelines/forms/), [Search](https://www.canva.dev/docs/apps/design-guidelines/search/).

**Nội dung tài liệu:** empty state cho biết cái gì đang trống, một đến hai câu hướng dẫn và một primary action; forms không chỉ dựa vào placeholder, label phải liên kết input, lỗi gần field; search nói rõ phạm vi, giữ query, hiển thị kết quả gần search, có reset/clear filters và no-results. Đây là guidance chính thức, không phải quan sát editor.

**Bài học áp dụng:**

- “What are you building?” mở bốn việc cụ thể thay vì hỏi người dùng tự ghép project/resource trước.
- Empty workspace không hiển thị dữ liệu mẫu như tài nguyên thật và không có renewal alert không thuộc trạng thái rỗng.
- Search theo tên có filter product và Clear filters, hiển thị số kết quả.
- Create Site có label, help, field error và focus vào input lỗi.
- AppForge có editor reference theo field, Add reference và review; giảm yêu cầu tự soạn JSON.

**Không mang về:** creative canvas, template marketplace, AI authoring, media uploader hoặc nhận diện tím/gradient của Canva. Không cài Canva SDK vào Permahub.

**Cách duyệt:** thử Empty và Network error bằng nút Design preview; tạo Site với tên không hợp lệ; thêm reference rồi submit thiếu field để thấy cách giữ dữ liệu và chỉ lỗi.

## 3. Apple — Thứ bậc thị giác và một thông điệp ở mỗi vùng

**Nguồn đã xem:** [homepage](https://www.apple.com/), [MacBook Pro](https://www.apple.com/macbook-pro/).

**Quan sát:** homepage nhóm mỗi sản phẩm thành tiêu đề ngắn, câu mô tả và các CTA nhận biết được như Learn more / Shop / Buy. Một số title chính đo được 56px trên desktop. Page tổ chức các đoạn giới thiệu quanh một sản phẩm, thay vì đưa toàn bộ chi tiết lên cùng mức ưu tiên.

**Bài học áp dụng:**

- Landing có một lời hứa trung tâm: “A home for what you build.”, một đoạn giải thích và CTA vào workspace.
- Display type lớn chỉ ở marketing; dashboard giữ cỡ chữ và density phục vụ thao tác.
- Site detail tách active content nổi bật với release history, không làm mọi dòng có cùng độ nổi.
- Bớt icon/decoration và dùng khoảng cách cùng weight để tạo hierarchy.

**Không mang về:** banner thương mại lặp, carousel tự chạy, nội dung quá lớn trong app hay CTA “Buy” không thuộc mô hình sản phẩm. Không dùng hình Apple làm asset của Permahub.

**Cách duyệt:** ở landing xác định ngay sản phẩm giúp làm gì và CTA tiếp theo; ở Site xác định active release trước khi đọc technical details.

## 4. Sui — Một bộ sản phẩm có vai trò rõ ràng

**Nguồn đã xem:** [Sui](https://www.sui.io/).

**Quan sát:** nội dung công khai phân biệt stack và vai trò: execution, persistent data, access to encrypted data, protected compute, liquidity, identity. Navigation chia Stack / Solutions / Network / Build và các đường bắt đầu theo mục tiêu. Không kiểm tra toàn bộ menu/animation hoặc đăng nhập.

**Bài học áp dụng:**

- Cùng một product family có bốn vai trò rõ: Bucket / Static Sites / Fullstack / AppForge.
- Landing cho xem “Store files & Git”, “Publish a website”, “Run a Preview”, “Version an application” bên cạnh tên product.
- Tách mục tiêu của developer khỏi chi tiết provider; Irys/Akash xuất hiện đúng nơi cần quyết định.

**Không mang về:** cấu trúc menu blockchain rộng, ecosystem catalog, wallet onboarding hoặc các tuyên bố performance của Sui. Permahub vẫn dùng Ed25519 identity hiện có.

**Cách duyệt:** từ một tác vụ như publish website, tìm được Static Sites mà không cần biết trước tên backend/provider.

## 5. Mysten Labs — Các nền tảng liên quan nhưng không bị trộn chức năng

**Nguồn đã xem:** [Mysten Labs](https://www.mystenlabs.com/).

**Quan sát:** section “See what we’re building” mô tả từng nền tảng/protocol bằng tên và một vai trò ngắn: Sui, Move, Seal, Walrus, DeepBook, Enoki. Product catalog tách với tin tức và câu chuyện công ty.

**Bài học áp dụng:**

- Landing có product chapters ngắn; mỗi product một job thay vì một đoạn quảng cáo chung cho tất cả.
- Chỉ đưa câu chuyện thương hiệu vào marketing; trong app ưu tiên resource và evidence.
- Quan hệ metadata / stored bytes / runtime được giải thích cụ thể, không gộp thành một trạng thái “deployed”.

**Không mang về:** protocol branding, hình ảnh thương hiệu hoặc toàn bộ bố cục newsroom. Không đổi storage của Permahub sang Walrus theo reference.

**Cách duyệt:** mô tả lại AppForge quản lý gì và tại sao metadata saved không có nghĩa mọi binary đã được backup.

## 6. CommandOSS — Giọng developer và các chương có chủ đích

**Nguồn đã xem:** [CommandOSS](https://commandoss.com/).

**Quan sát:** public content dùng thông điệp ngắn về shipping, section label dạng terminal `./ethos`, `./focus`, các nhóm được đánh số và mô tả lĩnh vực. Đây là site studio/portfolio, không phải dashboard quản trị sản phẩm.

**Bài học áp dụng:**

- Landing có eyebrow monospace dễ đọc, chương đánh số nhỏ và câu chữ gọn.
- Tinh thần xây dựng/phát hành thể hiện bằng sản phẩm thật trong preview, không cần slogan dài.
- V2 dùng “Ship with a clear view.” để dẫn về bằng chứng request → verification → activation.

**Không mang về:** cursor tùy biến, drag-only discovery, animation dày, terminal nhấp nháy, khẩu hiệu hoặc asset riêng của reference. Các dashboard state không bị biến thành phần trình diễn marketing.

**Cách duyệt:** giữ được cá tính của landing nhưng keyboard, mobile và reduced motion vẫn hiểu toàn bộ nội dung.

## 7. Trello — Nhìn thấy công việc và tiến trình

**Nguồn đã xem:** [Trello tour](https://trello.com/tour), [homepage](https://trello.com/).

**Quan sát:** tour công khai giới thiệu Inbox / Boards / Planner; card gom thông tin theo task, due date và checklist chia một việc lớn thành bước nhỏ. Không thực hiện kéo thả hay tạo board trong tài khoản thật.

**Bài học áp dụng:**

- Overview có “Needs your attention” với resource, lý do, thời hạn và link tới việc cần làm.
- Preview detail có các cột Requested → Provider observation → Application ready để đọc nhanh giai đoạn đã đạt và giai đoạn chưa đủ evidence.
- Release failure có checklist/timeline chỉ rõ asset lỗi và activation chưa thực hiện.

**Điều chỉnh quan trọng:** đây là lifecycle của hạ tầng, không phải task board tự cập nhật bằng tay. Các stage là **read-only observations**, không draggable. Không tự đánh dấu “ready” hoặc chạy retry mới khi chỉ di chuyển một card.

**Không mang về:** quản lý dự án kiểu Trello, calendar, social collaboration, AI assistant hay drag-and-drop là đường thao tác bắt buộc.

**Cách duyệt:** runtime unknown nằm ở bước đang chờ observation; không thể kéo vào Application ready để thay đổi trạng thái.

## 8. Cloudflare — Scope rõ và cấu hình theo đúng cấp

**Nguồn đã xem:** [homepage](https://www.cloudflare.com/), [Accounts, zones, and profiles](https://developers.cloudflare.com/fundamentals/concepts/accounts-and-zones/), [User profiles](https://developers.cloudflare.com/fundamentals/user-profiles/).

**Quan sát / guidance:** docs phân biệt profile settings với account settings và zone-level services; khi chọn account/zone, navigation liên quan tới scope đó. Đây là tài liệu chính thức; không tuyên bố đã kiểm tra dashboard có đăng nhập.

**Bài học áp dụng:**

- Workspace selector là ngữ cảnh chung; resource detail có breadcrumb và navigation cục bộ.
- Profile/identity không bị trộn với policy của compute hoặc provider wallet.
- Limits và capability blockers có phạm vi, label và hành động phù hợp; không tự chế quota.
- Usage giữ storage/build/compute riêng. V2 bỏ quota mẫu 1 GiB/60 phút để giảm nguy cơ đọc nhầm thành plan đã duyệt.

**Không mang về:** catalog hàng chục sản phẩm, cấu trúc zone/DNS không thuộc Permahub, commercial checkout hoặc màu cam thương hiệu.

**Cách duyệt:** biết đang thao tác workspace/resource nào, và giới hạn unknown không biến thành 0% hoặc Unlimited.

## Đối chiếu với v1

| V1 | V2 | Lý do |
|---|---|---|
| Landing chủ yếu giới thiệu bốn sản phẩm | Headline tập trung + một preview có nội dung cụ thể + product chapters | Tạo ưu tiên thị giác và giúp hiểu vai trò từng sản phẩm |
| Thanh review lớn phía trên mọi màn | Review launcher nhỏ ở góc, mở panel khi cần | Duyệt thiết kế mà không làm layout sản phẩm lệ thuộc toolbar |
| Product count strip ở đầu Overview | Continue shortcuts + attention rows + resource list | Ưu tiên quay lại công việc và việc cần xử lý |
| Chỉ search trong resource list | Scoped search + global Find + keyboard shortcuts | Tìm đúng đối tượng và chuyển màn nhanh |
| Chưa có ưu tiên quay lại resource | Starred sidebar + list/grid | Hỗ trợ công việc lặp lại, không thêm social features |
| Repository chỉ là hướng dẫn trong dialog | Code/Commits/Activity, branch, file search, README | Mang cấu trúc developer quen thuộc vào Bucket |
| Site có release list và các dialog | Active-content summary + release detail URL + failure timeline | Phân biệt active content, publication failure và routing |
| Publish trong modal | Trang ba bước, sidebar context, lỗi giữ dữ liệu | Dễ review và đọc ở mobile/large text |
| AppForge vẫn ít field minh hoạ | Reference editor có thêm dòng, validation, review manifest | Thay raw JSON bằng cấu trúc nhập liệu có thể hiểu |
| Preview chủ yếu status tiles + timeline | Observation summary + pipeline đọc theo giai đoạn | Hiểu unknown và readiness mà không tạo cảm giác đã chạy |
| Usage có quota minh hoạ | Chỉ measurement; limit chưa có được ghi rõ | Tránh nhầm sample limit với policy thương mại |

## Bằng chứng và kiểm chứng

- [Browser observations của reference](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/references/browser-observations.json>) — URL, response status, DOM text, controls và computed CSS.
- [Nội dung guidance Canva](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/references/canva-patterns.json>) — forms, empty states và search.
- [Prototype v2 độc lập](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/permahub-v2.html>) — mọi số liệu và kết quả là minh hoạ.
- [Đặc tả v2 và phạm vi handoff](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/design-v2.md>).

Việc một pattern xuất hiện trên nền tảng lớn không thay thế usability test cho Permahub. Sau duyệt hướng thiết kế, nên kiểm tra các tác vụ: chọn product đúng từ landing, kết nối identity, tìm Site, hiểu active release khi latest release failed, và giải thích Preview unknown. Không suy ra metric tăng trưởng từ prototype.
