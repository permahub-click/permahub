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
