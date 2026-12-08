# Permahub Docs — UI/UX v2

**07/12/2026 · Đã triển khai source `/docs/` · Chưa deploy Cloudflare**

Đặc tả này bổ sung loại trang **Documentation** cho thiết kế v2. Trang dùng tiếng Anh theo sản phẩm; bàn giao và hướng dẫn vận hành dùng tiếng Việt. [Bản duyệt độc lập](./docs-v2.html) được tạo từ HTML/CSS/JS của ứng dụng đã build, gồm đầy đủ 14 trang; không dùng dữ liệu account, không gọi API.

## Mục tiêu và bằng chứng

Người dùng chính được giả định là developer mới cài Permahub hoặc quay lại tìm một tác vụ/lỗi cụ thể. Luồng thành công: tìm đúng bài → thực hiện một bước → hiểu điều kiện và kết quả cần kiểm tra → tiếp tục bài kế tiếp hoặc mở workspace.

Rà soát mã xác nhận docs cũ thuộc landing app, còn import CSS dark-only cũ; homepage mới dùng hệ thống màu v2. Nội dung là một bài dài 13 phần, không có tìm kiếm; một số hướng dẫn onboarding/AppForge dùng nhãn và form kỹ thuật cũ. Link tiếng Việt bị ẩn theo toàn bộ header navigation trên mobile. Các kết luận này dựa vào source trước khi sửa, không phải nghiên cứu người dùng hay metric usability.

## Kiến trúc thông tin

| Nhóm | Trang / URL |
|---|---|
| Getting started | Introduction `/docs/`; Install the CLI `/docs/quickstart/`; Connect your workspace `/docs/workspace/`; Identity & keys `/docs/identity/` |
| Products | Bucket & Git `/docs/bucket-git/`; Static Sites `/docs/static-sites/`; Fullstack Preview `/docs/fullstack/`; AppForge `/docs/appforge/` |
| Guides | Build from source `/docs/builds/`; Usage & operations `/docs/operations/`; Account recovery `/docs/recovery/` |
| Reference | Legacy names & links `/docs/legacy-names/`; Troubleshooting `/docs/troubleshooting/`; CLI & API reference `/docs/reference/` |

FlashNS nằm trong **Legacy names & links**, giữ nội dung và command tương thích. Nó không trở thành sản phẩm thứ năm. Public owner explorer vẫn không đòi identity riêng tư.

Các anchor cũ `start`, `quickstart`, `identity`, `dashboard`, `git`, `deploy`, `flashns`, `fullstack`, `appforge`, `builds`, `usage`, `recovery`, `limits` và dạng `*-title` tiếp tục tới bài phù hợp. Chuyển trang bằng `location.replace` để Back không mắc vòng redirect. `#main` vẫn là skip target. Khi tắt JS, các section links cũ có thông báo và link tiếp tục, còn sidebar/bài viết vẫn hoạt động bằng HTML.

## Bố cục và thị giác

- Header: wordmark `p/ permahub.`, Docs, Search documentation, GitHub, chọn System/Light/Dark và Open workspace.
- Desktop >1200px: sidebar 240px, vùng đọc tối đa 864px gồm gutter, rail mục lục 200px; shell tối đa 1536px. Sidebar và rail có scroll độc lập khi quá chiều cao.
- 881–1200px: sidebar 224px, một vùng đọc; mục lục nằm trong disclosure trước nội dung.
- ≤880px: menu điều hướng dạng native dialog; nội dung một cột, search icon giữ accessible name. Open workspace và hướng dẫn tiếng Việt tiếp tục nằm trong menu.
- ≤480px: product cards và bài trước/sau xếp một cột; CTA quickstart mở rộng theo cột; gutter 16px. Không che document overflow.
- Shared colors, typography, focus và themes từ [design-tokens.css](../../design-tokens.css). Không import nguyên app stylesheet vì app áp margin sidebar cho mọi `main`.
- Reading text 16px/1.75; lede 17px; utility 12px; title 32–52px theo loại trang/width. Font system/Inter fallback; mono dành cho code, eyebrow và shortcut.
- Surface xanh-xám, accent lime, divider mảnh, panel 8px/control 6px. Không thêm gradient hoặc motion trang trí. Code dùng Shiki hai theme, đồng bộ với lựa chọn theme hiện tại.

Header được đo bằng ResizeObserver để anchor, sticky sidebar/rail và scroll offset theo chiều cao thực, kể cả khi text lớn khiến header wrap.

## Tương tác và trạng thái

**Tìm kiếm:** chỉ mục nội dung được tạo khi build và nhúng vào từng trang; không tải dịch vụ ngoài. Ctrl/⌘K hoặc `/` mở dialog; `/` không chiếm phím khi đang nhập field. Tìm cả title, mô tả và body; mã lỗi có `_` giữ nguyên. Kết quả ưu tiên title, rồi description, rồi body và hiển thị excerpt có highlight. Giới hạn 8 kết quả đầu, thông báo tổng số trang. Arrow keys chuyển link, Enter mở bài, Escape đóng và trả focus.

**Không có kết quả:** thông báo rõ, ví dụ từ khoá và Clear search. Query được giữ khi đóng/mở trong cùng trang. Search query được tạo bằng text nodes; không diễn giải thành HTML.

**Điều hướng:** sidebar current page có border, weight và `aria-current="page"`. Breadcrumb, mục lục trong bài, permalink heading, Previous/Next và footer Edit/Report hỗ trợ người đọc biết vị trí và tiếp tục. Rail theo dõi heading qua scroll, dùng `aria-current="location"`.

**Copy:** code block có nhãn Terminal và Copy. Thành công hiện Copied và thông báo live. Clipboard bị chặn: chọn text và hiện hướng dẫn Ctrl+C/⌘C; không báo thành công giả. Không thực thi command.

**Không có JavaScript:** nội dung, sidebar, code, mục lục và liên kết bài vẫn dùng được; search/copy/theme controls được ẩn cho đến khi có controller. System theme hoạt động bằng CSS.

**Theme:** dùng cùng preference `permahub-theme` với workspace. System xoá override và theo hệ điều hành. Lựa chọn theme là dữ liệu preference duy nhất được docs lưu.

## Nội dung và ranh giới sản phẩm

Tất cả phần hướng dẫn cũ được chuyển sang Markdown thay vì rút mất reference/recovery. Trang mới thêm đường bắt đầu ngắn, các product cards và CLI/API reference. Onboarding dùng tên control hiện tại; Create project và Site publication ưu tiên guided flow; AppForge ưu tiên field editor và draft version đang được load.

Các phân biệt được giữ nguyên:

- Metadata/generation reference khác upload, verification và activation.
- Site content active khác routing/TLS đã xác minh.
- Private metadata khác private Git transport; historical reads vẫn public.
- Preview desired running khác chain/lease/runtime/endpoint observed ready.
- Stop accepted khác confirmed closure/settlement; Mainnet không được bật.
- AppForge metadata release khác verified artifacts hoặc complete binary backup.
- Renewable Irys Devnet generations khác cam kết permanent retention.
- Local-folder `permahub deploy` vẫn bị chặn bởi `NATIVE_ACTIVATION_UNAVAILABLE`.

Không thay backend, quota, authority hoặc provider capabilities để làm tài liệu trông hoàn thiện hơn.

## Accessibility và acceptance

1. Một h1/trang, landmark và heading semantic; mọi điều hướng dùng link, action dùng button.
2. Search/menu dùng native dialog, nhãn rõ, modal focus containment, Escape/close và restore focus. Không tạo listbox giả cho danh sách link.
3. Search icon-only có accessible name; mọi input/select có label. Skip link đưa focus vào main.
4. Shared focus outline và readable tokens; trạng thái current không chỉ dựa màu. Mục tiêu touch 44px; không gọi đây là minimum AA bắt buộc.
5. Mọi trang reflow ở 320 CSS px, hai themes; tăng root text 200% và text-spacing override không tạo document overflow trong các trang đã thử.
6. `/docs` và `/docs/` hoạt động theo static hosting HTML handling; mọi bài con có canonical và không cần API để đọc.
7. Legacy anchors và heading links tới đúng bài; browser Back không lặp redirect.
8. Build/check asset; query mã lỗi ra đúng kết quả; clipboard failure có đường copy thủ công.

## Source và cách cập nhật

- [Content collection](../../apps/landing/src/content.config.ts): schema, metadata và loader.
- [Markdown content](../../apps/landing/src/content/docs/overview.md): bài viết; mỗi file có title, description, section, order và optional legacyAnchor.
- [DocsLayout](../../apps/landing/src/components/docs/DocsLayout.astro), [navigation](../../apps/landing/src/components/docs/DocsNavigation.astro), [stylesheet](../../apps/landing/src/styles/docs.css), [controller](../../apps/landing/src/scripts/docs.ts).
- [Browser tests](../../apps/landing/e2e/docs.spec.ts), chạy `bun run test:docs`; CI đã thêm cùng suite frontend hiện có.
- [Deploy Cloudflare](../../DOCS-CLOUDFLARE-DEPLOYMENT.md): landing-only beta deploy, build variables và production routing boundary.

Sau khi thay nội dung/giao diện, chạy `bun run build:landing`, rồi `node design-review/2026-12-07-v2/build-docs-preview.mjs` để tái tạo bản duyệt độc lập. Script preview không ghi ngược vào source. Mở [docs-v2.html](./docs-v2.html) bằng trình duyệt; URL hash chọn bài, liên kết nội bộ và tìm kiếm hoạt động trong iframe, liên kết ngoài mở tab mới. Đây là artifact duyệt thiết kế, không deploy file này làm ứng dụng.

## Kết quả kiểm tra

- Landing typecheck và build static đã đạt; Astro xuất homepage cùng 14 trang docs. Asset check của repo đã đạt.
- 8 E2E đã đạt trên production artifacts: route/canonical/heading; 24 legacy section/title redirects và Back; search body/keyboard/no-results; clipboard success/failure; mobile dialog/tiếng Việt/skip; 140 tổ hợp reflow (14 trang × 5 widths × 2 themes); 200% text + spacing; no-JavaScript reading.
- Hình chụp và thông tin lần kiểm tra ứng dụng nằm trong [docs-screens/verification.json](./docs-screens/verification.json). Các ảnh là ứng dụng đã build, không phải mock.
- Chưa kiểm tra VoiceOver/NVDA, thiết bị touch thật hoặc browser khác Chromium. E2E và geometry không phải chứng nhận WCAG đầy đủ. Không thực hiện deploy Cloudflare, không test provider/account mutations trong phạm vi docs.
