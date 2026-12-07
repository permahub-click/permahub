# Deploy tài liệu Permahub lên Cloudflare

Tài liệu này áp dụng cho landing/docs UI v2. `/docs/` và 13 bài con được Astro xuất thành HTML tĩnh trong landing app; Cloudflare phục vụ chúng bằng assets-only Worker `permahub-beta`.

Repo hiện cấu hình beta tại **https://permahub-beta.hackonteam.workers.dev/docs/**. Các bước dưới đây là hướng dẫn để bạn chạy; thay đổi docs chưa được tự động deploy trong lượt triển khai UI.

## 1. Chuẩn bị source và công cụ

Dùng Bun 1.4.2 và Node 24 như CI. Chạy từ thư mục gốc của repo, trên commit/branch đã review:

```sh
bun install --frozen-lockfile
./packages/worker/node_modules/.bin/wrangler login
./packages/worker/node_modules/.bin/wrangler whoami
```

Xác nhận đúng Cloudflare account đang chứa `permahub-beta`. Với CI, cấp API token qua secret manager và `CLOUDFLARE_ACCOUNT_ID` của account tương ứng; không ghi token vào repo. Dùng Wrangler local được pin bởi lockfile.

Kiểm tra `git status --short` trước khi build. Astro build toàn bộ source trên filesystem, bao gồm cả file chưa commit. Nhánh `release/docs-ui-v2-20261207` tích hợp docs trên nền `release/workspace-ui-20261207`; thay đổi backend storage chưa commit được giữ riêng trong working tree gốc. Dùng checkout sạch của nhánh docs đã review để tránh đưa thay đổi ngoài phạm vi vào artifact phát hành.

## 2. Build đúng liên kết beta

Các biến `PUBLIC_…` được nhúng **khi build**, không được thay thế lúc Wrangler upload:

```sh
export PUBLIC_PERMAHUB_SITE_URL=https://permahub-beta.hackonteam.workers.dev
export PUBLIC_PERMAHUB_DASHBOARD_URL=https://permahub-dashboard-beta.hackonteam.workers.dev

bun run --cwd apps/landing typecheck
bun run build:landing
```

`bun run build` ở root chỉ build dashboard, nên không cập nhật docs. `bun run build:landing` build homepage và docs, rồi kiểm tra asset ≤95.000 bytes theo quy tắc của repo. Checker quét cả `dist` của ứng dụng khác nếu có; khi thất bại, đọc đúng đường dẫn asset mà nó báo.

Kiểm tra hành vi docs bằng Chromium:

```sh
bunx playwright install chromium
bun run test:docs
```

Từ thư mục `apps/landing`, duyệt artifact đã build bằng:

```sh
bunx astro preview --host 127.0.0.1 --port 4322
```

Mở `http://127.0.0.1:4322/docs/`, kiểm tra tìm kiếm, bài con và liên kết workspace. Quay lại thư mục gốc repo trước bước deploy.

## 3. Phát hành landing/docs beta

Sau khi đã kiểm tra artifact, chạy:

```sh
./packages/worker/node_modules/.bin/wrangler deploy --config apps/landing/wrangler.beta.jsonc
```

Lệnh này phát hành **toàn bộ landing `dist`**, gồm homepage và docs. Không có bước migration D1, API deploy, dashboard deploy, funding hay provider setup trong một lần phát hành chỉ đổi docs. Ghi lại Worker version/deployment ID và URL Wrangler trả về để đối chiếu hoặc rollback.

Repo chỉ có workflow GitHub **validate**, chưa có workflow tự deploy. Push GitHub không tự phát hành lên Cloudflare theo cấu hình hiện tại.

## 4. Kiểm tra sau deploy

```sh
curl -I https://permahub-beta.hackonteam.workers.dev/docs
curl -I https://permahub-beta.hackonteam.workers.dev/docs/
curl -I https://permahub-beta.hackonteam.workers.dev/docs/quickstart/
curl -I https://permahub-beta.hackonteam.workers.dev/docs/static-sites/
```

Với HTML handling mặc định của Cloudflare, `/docs` chuyển hướng sang `/docs/`; các URL có slash trả HTML. Sau đó mở trang trên trình duyệt và kiểm tra:

- Canonical và **Open workspace** trỏ tới đúng beta.
- `/docs/#quickstart` tới bài Install the CLI; Back vẫn hoạt động. Hash được xử lý tại trình duyệt, `curl` không kiểm tra được việc này.
- Tìm `NATIVE_ACTIVATION_UNAVAILABLE`, mở kết quả, thử một query không có kết quả rồi Clear search.
- Menu tại 320px, link tiếng Việt, Tab/Escape và light/dark; JS/CSS không trả 404.
- Quickstart copy lệnh có phản hồi. Nếu clipboard bị chặn, nội dung được chọn để copy thủ công.

Không có SPA fallback trong config: URL docs không tồn tại phải trả 404, thay vì trả homepage với HTTP 200. Canonical `/docs/` và URL bài con là các static routes độc lập.

## Production và custom domain

Repo hiện **chưa có frontend production Wrangler config**. `packages/worker/wrangler.jsonc` là API production, có route apex/wildcard `permahub.click/*`; đây không phải cấu hình landing. Deploy beta ở trên không cập nhật `https://permahub.click/docs/`.

Để chuyển docs lên production, trước tiên xác định Worker đang phục vụ homepage/domain thật và ownership của các route. Tạo/review cấu hình frontend production hoặc routing cho Worker đó, build với site/dashboard production URLs, rồi deploy vào đúng Worker. Không thay route wildcard của API chỉ để đưa docs lên. Nếu bạn muốn giữ beta và production riêng, dùng hai Worker/config riêng và kiểm tra route overlap trong Cloudflare.

Nếu chủ động phát hành cả backend/UI ngoài docs, làm theo [BETA-DEPLOYMENT.md](./BETA-DEPLOYMENT.md), review migration và backup riêng. Wrangler đọc mọi migration `.sql` trong thư mục, kể cả file chưa được Git theo dõi; không chạy chuỗi migrate/API deploy cho một thay đổi docs đơn thuần.

## Tham khảo

- [Cloudflare Static Assets configuration](https://developers.cloudflare.com/workers/static-assets/binding/)
- [Cloudflare HTML handling](https://developers.cloudflare.com/workers/static-assets/routing/advanced/html-handling/)
- [Wrangler login](https://developers.cloudflare.com/workers/wrangler/commands/general/#login)
- [Cloudflare D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/)
