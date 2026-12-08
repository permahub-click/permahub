# Permahub v2 — Mở và duyệt

Bản thiết kế này chưa áp dụng vào Permahub. Không có thay đổi ứng dụng hoặc deployment.

**Mở [prototype v2](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/permahub-v2.html>) bằng trình duyệt.** Một file độc lập, mở offline; không cần chạy server. Có thể dùng nút “V2 · Design preview” ở góc dưới để chuyển màn, theme và trạng thái mẫu.

- [Thiết kế, flow, khác biệt với v1 và kiểm tra](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/design-v2.md>).
- [Tám reference → quyết định thiết kế](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/reference-to-design.md>).
- [Bản v1 để so sánh](</home/bernieweb3/projects/permahub/design-review/2026-12-07/prototype/permahub-redesign.html>).

| Màn nên xem | Desktop | Mobile |
|---|---|---|
| Landing | [Mở ảnh](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/screens/landing-desktop.png>) | [Mở ảnh](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/screens/landing-mobile.png>) |
| Workspace | [Mở ảnh](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/screens/workspace-desktop.png>) | [Mở ảnh](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/screens/workspace-mobile.png>) |
| Repository | [Mở ảnh](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/screens/repository-desktop.png>) | [Mở ảnh](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/screens/repository-mobile.png>) |
| Site detail | [Mở ảnh](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/screens/site-desktop.png>) | [Mở ảnh](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/screens/site-mobile.png>) |
| Publish review | [Mở ảnh](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/screens/publish-review.png>) | [Mở ảnh](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/screens/publish-mobile.png>) |
| Preview status | [Mở ảnh](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/screens/deployment-desktop.png>) | [Mở ảnh](</home/bernieweb3/projects/permahub/design-review/2026-12-07-v2/screens/deployment-mobile.png>) |

Các luồng nên thử: Create project với tên không hợp lệ → sửa và tạo draft; Find resource bằng ⌘/Ctrl K; Starred; Site r19 failed trong khi r18 active; Publish release với state Network / publish error rồi Retry; Preview Stop với safe cancellation; AppForge Add reference và validation.

Các số liệu, key, record và kết quả đều là minh hoạ. Quota/provider availability không phải cam kết mới. Browser kiểm tra reflow/tương tác; chưa có screen-reader hoặc pixel-level visual review. Canva Home bị chặn; các bài học Canva được lấy từ design guidelines chính thức.

Source của prototype có thể tái đóng gói và kiểm tra bằng các lệnh dưới đây. Đây chỉ là phát triển bộ đề xuất, không build/deploy ứng dụng:

```sh
python3 design-review/2026-12-07-v2/build-prototype.py
node design-review/2026-12-07-v2/verify-prototype.mjs
```
