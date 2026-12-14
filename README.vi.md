# Permahub

**Xây dựng, quản lý phiên bản và xuất bản dự án web trong một workspace dành cho developer.** Permahub kết hợp kho Git, website tĩnh, bản xem trước container và metadata phát hành ứng dụng trong cùng control plane có ký xác thực, dashboard web và CLI.

[English](README.md) · [Tài liệu người dùng](apps/landing/src/content/docs/overview.md) · [Hướng dẫn bắt đầu tiếng Việt](apps/landing/src/content/docs/getting-started-vi.md)

## Sản phẩm

- **Bucket** — kho Git riêng với quyền truy cập theo workspace. Clone và push bằng Permahub CLI cùng Git remote helper.
- **Static Sites** — đăng ký generation nội dung, xác minh, tạo release bất biến rồi kích hoạt hoặc khôi phục channel. Hiện chưa hỗ trợ xuất bản trực tiếp từ thư mục trên máy; khả năng phụ thuộc các dịch vụ được cấu hình cho installation.
- **Fullstack** — ghi nhận release OCI gắn digest và gửi yêu cầu Akash Sandbox Preview một cách tường minh khi policy và provider cho phép. Preview dành cho thử nghiệm, không dùng production.
- **AppForge** — quản lý phiên bản metadata ứng dụng, manifest và tham chiếu artifact thành các release bất biến. Việc ghi tham chiếu không chứng minh dữ liệu tồn tại; hiện chưa có luồng tải binary độc lập.

## Cách hoạt động

Worker API trên Cloudflare xác thực yêu cầu Ed25519 đã ký và áp dụng policy cho account, workspace, project và sản phẩm. D1 lưu dữ liệu control plane; Durable Objects điều phối thao tác Git; KV phục vụ các bản chiếu đọc. Astro dashboard và Bun CLI dùng chung API contract. Git remote helper được viết bằng Rust.

Tham chiếu lưu trữ mới hướng tới Irys Devnet. Preview Fullstack hướng tới Akash Sandbox. Xuất bản, xác minh, build, sao lưu, routing và compute cần các dịch vụ tin cậy cùng policy tương ứng được cấu hình cho installation. Yêu cầu được chấp nhận chưa chứng minh thao tác bên ngoài đã hoàn tất. Xóa metadata không xóa dữ liệu đã gửi đến provider lưu trữ.

## Dùng public beta

- [Dashboard](https://permahub-dashboard-beta.hackonteam.workers.dev/overview/)
- [Tài liệu](https://permahub-beta.hackonteam.workers.dev/docs/)
- [API](https://permahub-api-beta.hackonteam.workers.dev/)

Beta là môi trường sandbox. Chỉ dùng dữ liệu không nhạy cảm, tự giữ bản sao độc lập và không xem đây là cam kết sẵn sàng production hay bảo đảm thời gian lưu trữ.

## Chạy trên máy cá nhân

Cần Bun 1.4.2, Node.js 24, Git và Rust/Cargo để build CLI cùng Git helper.

```sh
git clone https://github.com/permahub-click/permahub.git
cd permahub
bun install --frozen-lockfile
```

Chạy API local bằng binding fixture trong terminal thứ nhất:

```sh
./packages/worker/node_modules/.bin/wrangler dev --config packages/worker/wrangler.local.jsonc --ip 127.0.0.1 --port 8787
```

Mở terminal thứ hai để chạy dashboard trỏ tới API local:

```sh
PUBLIC_PERMAHUB_API_URL=http://127.0.0.1:8787 PUBLIC_PERMAHUB_ENV=local bun run dev
```

Dashboard chạy tại `http://127.0.0.1:4321`. Chạy site tài liệu bằng `bun run dev:landing` tại `http://127.0.0.1:4322`.

Các lệnh build và kiểm tra thường dùng:

```sh
bun run typecheck
bun run build
bun run build:landing
```

Xem [quickstart](apps/landing/src/content/docs/quickstart.md) để cài CLI, tạo khóa mã hóa và làm theo hướng dẫn sản phẩm. [CAPABILITIES.md](CAPABILITIES.md) ghi các policy và giới hạn hiện tại; [DEVELOPMENT.md](DEVELOPMENT.md) hướng dẫn contributor cùng danh sách lệnh kiểm tra.

## Cấu trúc repository

| Đường dẫn | Nội dung |
| --- | --- |
| `apps/web` | Astro dashboard và giao diện workspace trên trình duyệt |
| `apps/landing` | Landing page và tài liệu người dùng tại `/docs` |
| `packages/worker` | Cloudflare Worker API và các migration D1 |
| `packages/cli` | Permahub command-line client |
| `packages/git-helper` | Git remote helper viết bằng Rust |
| `packages/shared` | API contract và tiện ích ký dùng chung |
| `packages/providers`, `packages/builds`, `packages/akash-adapter` | Ranh giới tích hợp storage, build và Akash |

## Giấy phép

Permahub sử dụng giấy phép [AGPL-3.0-only](LICENSE).
