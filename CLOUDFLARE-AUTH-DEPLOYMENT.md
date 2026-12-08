# Deploy Permahub beta lên Cloudflare với WorkOS/AuthKit

Hướng dẫn này dùng ba Worker beta đã có cấu hình trong repo. Chạy lệnh từ thư mục gốc của repo. Push GitHub chỉ lưu mã nguồn; workflow hiện tại chạy kiểm thử, không tự deploy Cloudflare.

| Thành phần | URL beta | Wrangler config |
| --- | --- | --- |
| API | `https://permahub-api-beta.hackonteam.workers.dev` | [API beta config](<packages/worker/wrangler.beta.jsonc>) |
| Dashboard | `https://permahub-dashboard-beta.hackonteam.workers.dev` | [Dashboard beta config](<apps/web/wrangler.beta.jsonc>) |
| Landing và docs | `https://permahub-beta.hackonteam.workers.dev` | [Landing beta config](<apps/landing/wrangler.beta.jsonc>) |

Nếu dùng Cloudflare account khác, thay ba hostname bằng URL Wrangler trả về. D1/KV ID trong config thuộc account beta cũ; tạo tài nguyên trong account mới và cập nhật binding trước khi deploy. `packages/worker/wrangler.jsonc` là API production với route apex/wildcard và hiện chưa có `CONTROL_DB`; không dùng config đó cho các lệnh beta dưới đây.

## 1. Chuẩn bị công cụ và Cloudflare account

Dùng Node 24, Bun 1.4.2 và Wrangler cục bộ đã pin trong lockfile:

```sh
bun install --frozen-lockfile
./packages/worker/node_modules/.bin/wrangler login
./packages/worker/node_modules/.bin/wrangler whoami
```

Đăng nhập Cloudflare account đang sở hữu các Worker và database beta. Với máy chủ/CI không dùng browser login, tạo Cloudflare API token và cung cấp `CLOUDFLARE_API_TOKEN` qua secret manager; lấy `CLOUDFLARE_ACCOUNT_ID` từ Cloudflare Dashboard, mục Account ID của account tương ứng. Token cần quyền deploy Workers và quyền D1/KV cho tài nguyên đang dùng; khi dùng template **Edit Cloudflare Workers**, kiểm tra và bổ sung **D1 Edit** nếu chưa có. Beta không cần thay DNS hoặc route custom domain.

Không ghi API token Cloudflare vào Git hoặc biến `PUBLIC_…`. Các lệnh `secret put` phía dưới sẽ hỏi giá trị bí mật trực tiếp trong terminal.

## 2. Lấy biến WorkOS và cấu hình phương thức đăng nhập

Tạo/chọn một môi trường development/staging trong WorkOS Dashboard dành cho beta. Dùng client ID và API key của cùng môi trường.

| Biến | Lấy ở đâu / giá trị beta | Đặt ở đâu |
| --- | --- | --- |
| `WORKOS_CLIENT_ID` | WorkOS Dashboard → API Keys, Client ID có dạng `client_…` | `vars` của API Worker |
| `WORKOS_API_KEY` | WorkOS Dashboard → API Keys, Secret API Key | Cloudflare Worker secret |
| `WORKOS_REDIRECT_URI` | `https://permahub-api-beta.hackonteam.workers.dev/api/auth/callback` | `vars` của API Worker và allowlist redirect trong WorkOS |
| `AUTH_WEB_ORIGIN` | `https://permahub-dashboard-beta.hackonteam.workers.dev` | `vars` của API Worker |
| `CONTROL_ENVIRONMENT` | `sandbox`, đã có trong config beta | `vars` của API Worker |

Trong WorkOS Dashboard:

1. Trong ứng dụng AuthKit → **Redirects**, đặt đủ ba mục sau. Scheme, hostname và đường dẫn phải khớp:

   | Mục trong WorkOS | Giá trị beta |
   | --- | --- |
   | Redirect URI | `https://permahub-api-beta.hackonteam.workers.dev/api/auth/callback` |
   | Initiate login URI | `https://permahub-dashboard-beta.hackonteam.workers.dev/login` |
   | Sign-out URI (đặt làm default) | `https://permahub-dashboard-beta.hackonteam.workers.dev/` |

   `/login` tạo/lưu key trong trình duyệt rồi tự bắt đầu AuthKit qua `/api/auth/login?device_id=…`; sau callback vẫn phải xác nhận thiết bị. Không đặt Initiate login URI thành `/api/auth/login` không có `device_id`, hoặc thành callback. Deploy dashboard có route `/login` trước khi kiểm tra luồng này.

   Sign-out URI là trang WorkOS chuyển về sau khi kết thúc phiên, không phải API thực hiện đăng xuất. Không đặt thành `/api/auth/logout`: endpoint đó chỉ nhận POST có CSRF token để kết thúc phiên enrollment. Đặt Sign-out URI không tự xóa/revoke browser device key; dashboard có nút **Forget this browser’s device key** để xóa bản key lưu trên trình duyệt.

2. Bật Google, GitHub và Email + Password trong cấu hình AuthKit. Với OAuth credentials riêng, tạo OAuth application ở Google/GitHub rồi nhập client ID/secret vào WorkOS theo callback WorkOS hiển thị. Callback của Google/GitHub là callback do WorkOS cung cấp; callback Permahub ở bảng trên là bước WorkOS trả người dùng về ứng dụng.
3. Hoàn tất cấu hình email theo yêu cầu môi trường WorkOS. Account phải có email đã xác minh trước khi Permahub cho phép liên kết key.

Google/GitHub client secret được lưu trong WorkOS, không đặt vào frontend Permahub. App dùng hosted AuthKit, không yêu cầu thêm `GOOGLE_CLIENT_SECRET`, `GITHUB_CLIENT_SECRET`, `SESSION_SECRET` hoặc cookie password trong Worker.

## 3. Đặt Worker vars và secret

Sửa riêng đối tượng `vars` trong `packages/worker/wrangler.beta.jsonc`, giữ nguyên các binding D1/KV/Durable Objects:

```jsonc
"vars": {
  "CONTROL_ENVIRONMENT": "sandbox",
  "WORKOS_CLIENT_ID": "client_THAY_BANG_CLIENT_ID_CUA_BAN",
  "WORKOS_REDIRECT_URI": "https://permahub-api-beta.hackonteam.workers.dev/api/auth/callback",
  "AUTH_WEB_ORIGIN": "https://permahub-dashboard-beta.hackonteam.workers.dev"
},
"triggers": {
  "crons": ["*/5 * * * *"]
}
```

Đặt secret bằng lệnh sau, rồi dán WorkOS Secret API Key khi Wrangler hỏi:

```sh
./packages/worker/node_modules/.bin/wrangler secret put WORKOS_API_KEY --config packages/worker/wrangler.beta.jsonc
```

Đây là secret của API Worker, không phải shell env cho bước build frontend. Chỉ export `WORKOS_API_KEY` trong terminal không khiến Wrangler tự đưa nó vào runtime đã deploy. `wrangler secret list --config packages/worker/wrangler.beta.jsonc` kiểm tra tên secret đã cấu hình, không hiển thị giá trị.

Cron Trigger gọi scheduled handler hiện có, gồm cleanup auth và các consumer bảo trì khác. Không có trigger thì handler không tự chạy theo lịch. Cleanup auth giữ dữ liệu tạm đến khi hết hạn hơn 24 giờ; không xóa account, key hoặc audit enrollment.

## 4. Kiểm tra binding và backup D1

API beta đã có:

- D1 `permahub-beta-control`, binding `CONTROL_DB`.
- KV namespace riêng, binding `PERMAHUB_KV`.
- Durable Objects `REPOS` và `OBJECTS` cùng migration classes của Worker.

Đây là Cloudflare bindings, không phải chuỗi env vars để tự tạo bằng tay. Kiểm tra account và các ID trong config trước khi dùng remote database.

```sh
./packages/worker/node_modules/.bin/wrangler d1 migrations list CONTROL_DB --remote --config packages/worker/wrangler.beta.jsonc
```

Lưu bản export ngoài repo trước khi áp dụng các migration mới, gồm `0016_storage_attribution.sql`, `0017_account_auth.sql` và `0018_access_control.sql` nếu đang pending:

```sh
mkdir -p ../permahub-backups
chmod 700 ../permahub-backups
(
  umask 077
  ./packages/worker/node_modules/.bin/wrangler d1 export CONTROL_DB --remote --config packages/worker/wrangler.beta.jsonc --output "../permahub-backups/beta-before-auth-$(date +%Y%m%d-%H%M%S).sql"
)

./packages/worker/node_modules/.bin/wrangler d1 migrations apply CONTROL_DB --remote --config packages/worker/wrangler.beta.jsonc
```

Đọc danh sách migration trước khi chấp nhận apply. Không commit bản export: database có thể chứa email, account metadata và trạng thái đăng nhập. Nếu không có migration pending, không cần áp dụng lại SQL thủ công.

## 5. Đặt biến public và build frontend

Các biến dưới đây được nhúng vào JavaScript/HTML khi Astro build. Chúng là URL và tên environment công khai, không phải secrets:

```sh
export PUBLIC_PERMAHUB_API_URL=https://permahub-api-beta.hackonteam.workers.dev
export PUBLIC_PERMAHUB_ENV=sandbox
export PUBLIC_PERMAHUB_DASHBOARD_URL=https://permahub-dashboard-beta.hackonteam.workers.dev
export PUBLIC_PERMAHUB_SITE_URL=https://permahub-beta.hackonteam.workers.dev

bun run build
bun run build:landing
```

Phải dùng cùng giá trị `sandbox` cho frontend, Worker và CLI signed requests. Nếu thiếu API URL khi build, frontend có thể dùng default production API. Đổi vars trong Cloudflare sau khi upload static assets không thay thế các giá trị đã nhúng; cần build và deploy frontend lại.

## 6. Deploy ba Worker

Sau khi migrations, cấu hình auth và frontend build đã sẵn sàng:

```sh
./packages/worker/node_modules/.bin/wrangler deploy --config packages/worker/wrangler.beta.jsonc
./packages/worker/node_modules/.bin/wrangler deploy --config apps/web/wrangler.beta.jsonc
./packages/worker/node_modules/.bin/wrangler deploy --config apps/landing/wrangler.beta.jsonc
```

Ghi lại version/deployment ID và URL Wrangler trả về. Các lệnh này cập nhật API, dashboard và landing/docs beta. `bun run --cwd packages/worker deploy` dùng cấu hình mặc định production nên không dùng lệnh đó cho beta.

## 7. Kiểm tra sau deploy

```sh
curl --fail-with-body https://permahub-api-beta.hackonteam.workers.dev/api/auth/config
curl -I https://permahub-dashboard-beta.hackonteam.workers.dev/overview
curl -I https://permahub-beta.hackonteam.workers.dev/docs/

./packages/worker/node_modules/.bin/wrangler tail --config packages/worker/wrangler.beta.jsonc
```

Auth config mong đợi:

```json
{"configured":true,"methods":["google","github","email_password"],"environment":"sandbox"}
```

`configured:true` xác nhận các binding có mặt và origin hợp lệ, chưa chứng minh API key hoặc cấu hình provider hoạt động. Mở dashboard, chọn Sign in, thử từng phương thức, hoàn tất xác minh email, so sánh mã thiết bị/public key và bấm Authorize. Sau khi quay về dashboard, refresh để kiểm tra browser key được phục hồi.

CORS có thể kiểm tra bằng:

```sh
curl -i -X OPTIONS https://permahub-api-beta.hackonteam.workers.dev/api/auth/device/start \
  -H 'Origin: https://permahub-dashboard-beta.hackonteam.workers.dev' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: content-type'
```

Mong đợi `204`, `Access-Control-Allow-Origin` đúng dashboard origin và `Access-Control-Allow-Credentials: true`.

Với CLI đã build/cài phiên bản mới:

```sh
export PERMAHUB_API_URL=https://permahub-api-beta.hackonteam.workers.dev
export PERMAHUB_ENVIRONMENT=sandbox
permahub login --environment sandbox
permahub account identity --environment sandbox
```

Chỉ authorize khi trình duyệt hiển thị đúng mã và public key CLI đã in. Nếu dùng key đã mã hóa, cung cấp `PERMAHUB_KEY_PASSPHRASE` qua secret manager hoặc nhập an toàn trong shell; không gửi passphrase/private key lên Cloudflare.

## Giới hạn và xử lý lỗi thường gặp

- `configured:false`: kiểm tra D1 binding, cả bốn biến auth và `CONTROL_ENVIRONMENT`; secret phải thuộc đúng API Worker/config.
- `ORIGIN_FORBIDDEN`: dashboard thực tế, `AUTH_WEB_ORIGIN` và các `PUBLIC_…` đã build phải cùng môi trường. Origin không có path. Nếu lỗi xảy ra sau khi bấm **Authorize this device**, API phải dùng `Referrer-Policy: same-origin`; bản cũ dùng `no-referrer` làm Chromium gửi `Origin: null` khi submit form. Deploy lại API chứa bản sửa rồi bắt đầu login mới; giữ nguyên kiểm tra Origin và CSRF.
- `AUTH_PROVIDER_REJECTED`: kiểm tra WorkOS API key/client ID cùng môi trường, callback allowlist, cấu hình phương thức đăng nhập; tạo login request mới vì OAuth state chỉ dùng một lần.
- `EMAIL_UNVERIFIED`: xác minh email trong WorkOS rồi bắt đầu lại luồng đăng nhập.
- `ACCOUNT_LINK_CONFLICT`: không tự gộp account hoặc ghi đè key; dùng đúng WorkOS identity/key. Nếu hai thiết bị enroll lần đầu đồng thời, request bị 409 có thể đăng nhập lại để dùng account vừa tạo.
- Cấu hình này hoàn tất hạ tầng core/account login. Native Irys write/readback, publisher renewal, OCI registry/builder và Akash Sandbox cần hạ tầng, signer và policy riêng. Các trusted port dạng object/function trong backend không thể được cấu hình chỉ bằng cách thêm chuỗi env vars tùy ý. Khi chưa cấu hình, tính năng liên quan tiếp tục trả lỗi unavailable theo thiết kế.
- Private Bucket/Git kiểm soát truy cập API; dữ liệu upload lên storage vĩnh viễn không được mã hóa bởi luồng auth này.

Tham khảo giao thức và vận hành: [Account authentication API](packages/worker/src/modules/account-auth/API.md), [Local development](DEVELOPMENT.md), [Beta deployment history](BETA-DEPLOYMENT.md), [Docs-only deployment](DOCS-CLOUDFLARE-DEPLOYMENT.md).
