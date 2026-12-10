---
title: "Hướng dẫn test MVP"
description: "Checklist test trải nghiệm Permahub an toàn trên beta, từ workspace đến Git clone."
section: "Getting started"
order: 3
legacyAnchor: "mvp-testing"
---

## Trước khi bắt đầu: xác nhận môi trường

Bản beta công khai dùng các địa chỉ sau:

- Dashboard: <https://permahub-dashboard-beta.hackonteam.workers.dev>
- API: <https://permahub-api-beta.hackonteam.workers.dev>
- Landing/docs: <https://permahub-beta.hackonteam.workers.dev>

Đây là môi trường `sandbox` của control plane, **không** có nghĩa là đã cấu hình dịch vụ lưu trữ, publisher, builder hoặc Akash. Các bản ghi thử nghiệm beta có thể bị reset. Chỉ dùng dữ liệu vô hại, không thể thay thế; nội dung Git đã upload có thể không xóa được khỏi lưu trữ lâu dài. Không đưa secret, mã riêng tư hoặc dữ liệu khách hàng vào thử nghiệm.

Nếu đăng nhập/account chưa được bật cho bản beta, dừng ở bước kiểm tra trang/docs và nhờ operator xác nhận cấu hình AuthKit. Không chuyển sang production để né lỗi đăng nhập hoặc lỗi policy.

## 1. Đi qua luồng workspace và Bucket trên dashboard

1. Mở dashboard beta, vào **Overview** rồi **Connect workspace**. Chọn API environment `Sandbox`.
2. Kết nối đúng account/key đang sở hữu project `hackonteam`. Không claim một account mới chỉ để thử: account mới sẽ không có project/bucket hiện tại.
3. Mở **Bucket**, chọn project `hackonteam` có loại **Bucket**, rồi chọn Bucket resource có tên `hackonteam`.
4. Kiểm tra phần **Resource history and evidence**. Có thể kiểm tra thêm **Usage**, **Activity**, **Operations** và **Settings** để đánh giá điều hướng, trạng thái rỗng, lỗi và bản ghi signed.
5. Trong phần **Create repository metadata**, xác nhận repository đã có. Nếu chưa, tạo repository thử tên chữ thường `hackonteam` và branch mặc định `main`. Ghi lại `name`, `bucket_id`, `legacy_owner` và trạng thái/version của bản ghi.

Ba tên này không đồng nghĩa: `hackonteam` project là nhóm tài nguyên; `hackonteam` Bucket là resource; tên repository là trường `name` của bản ghi Git. Tạo repository metadata **không** tạo commit, refs hoặc file để clone.

## 2. Lấy URL Git đúng (sửa lỗi hiện tại)

URL có dạng:

```text
permahub://ed25519:<64 ký tự hex thường của public key owner>/<repository-name>
```

Trong đó owner phải là giá trị `legacy_owner` trên đúng repository record; **không** phải project slug, Bucket name hay tên account. Tên repo phải là `name` của record. Vì thế URL `permahub://hackonteam/hackonteam` báo `Invalid owner identity`: `hackonteam` không có dạng identity `ed25519:...`.

Bạn có thể đọc bản ghi repo đã được signed-query từ terminal. Đặt CLI cùng môi trường với dashboard trước:

```bash
export PERMAHUB_API_URL=https://permahub-api-beta.hackonteam.workers.dev
export PERMAHUB_ENVIRONMENT=sandbox
```

Dùng key của account đang sở hữu hoặc được cấp quyền vào Bucket; nhập passphrase qua prompt ẩn nếu key đã mã hóa. Sau đó xác thực thiết bị và đọc danh sách:

```bash
permahub login --environment sandbox
permahub bucket list --environment sandbox
permahub bucket repos --environment sandbox
```

Trong kết quả `permahub bucket repos`, tìm dòng có `bucket_id` của Bucket `hackonteam` và `name` đúng repository; copy nguyên `legacy_owner`. Nếu chưa có repository record, tạo/kiểm tra ở dashboard trước. Trên bản CLI/Git helper tương thích, authenticated Git discovery dùng record này để tìm Bucket và kiểm tra quyền. Giữ `legacy_owner` trong remote ngay cả khi đang ký bằng một collaborator hoặc device key khác.

Có thể dùng bản ghi repository trong dashboard tại Bucket → **Resource history and evidence** → **bucket/repos**. Nếu terminal trả lỗi account hoặc không tìm thấy record, kiểm tra ba điều: `PERMAHUB_API_URL` là **API beta**, `PERMAHUB_ENVIRONMENT=sandbox`, và key/CLI login đúng account. CLI mặc định dùng production nếu không đặt API URL; đăng nhập browser không tự cấu hình terminal.

## 3. Thử clone và kiểm tra nội dung

Đảm bảo có cả `permahub` và `git-remote-permahub` trên `PATH`:

```bash
command -v permahub
git --version
command -v git-remote-permahub
```

Thay placeholder bằng `legacy_owner` và `name` thật của repository rồi clone:

```bash
OWNER='ed25519:thay-bằng-64-ký-tự-public-key'
REPO='hackonteam'
git clone "permahub://${OWNER}/${REPO}"
```

Lưu ý chỉnh giá trị `OWNER` thành public identity thật trước khi chạy. Public identity được phép chia sẻ; không bao giờ chép private key hay passphrase vào remote/URL.

- Nếu clone thành công, kiểm tra branch, file và nội dung: `git -C "$REPO" status --short --branch`, `git -C "$REPO" log --oneline --all`.
- Nếu repository metadata chưa có Git refs, clone rỗng là kết quả có thể xảy ra; không có commit/file để tải. Tạo metadata không import Git repo hiện tại.
- Nếu clone báo `Invalid owner identity`, URL chưa dùng `legacy_owner` đúng định dạng hoặc helper cũ; lỗi này xuất hiện trước request API.
- Nếu clone báo API, 404 hoặc permission error, kiểm tra lại API/environment, trạng thái repo và quyền account. Repository private yêu cầu CLI đã `login` bằng account được phép; clone public anonymous chỉ đúng khi repository được cấu hình public và API triển khai hỗ trợ route đó.

Để biên dịch đúng Git helper/CLI từ checkout này cho thử nghiệm cục bộ:

```bash
cargo build --locked --bin git-remote-permahub
bun run --cwd packages/cli build
export PATH="$PWD/target/debug:$PATH"
export PERMAHUB_CLI_BIN="$PWD/packages/cli/dist/permahub"
```

Mở terminal mới nếu cần rồi kiểm tra lại hai lệnh `command -v` phía trên. Giữ `PERMAHUB_API_URL` và `PERMAHUB_ENVIRONMENT` đã đặt.

## 4. Push/pull chỉ khi operator xác nhận publisher hoạt động

Không dùng `git push` làm bước smoke test mặc định. Push sẽ ghi Git objects/refs; để ghi mới cần native Irys Devnet uploader, signer, approved finite policy và chấp nhận từ server. Các cấu hình beta đã ghi nhận không provision publisher/registry/compute tự động; thiếu cấu hình phải giữ nguyên lỗi fail-closed. Hỏi operator xác nhận rõ các capability và policy trước khi thử. Không dùng dữ liệu cần bảo mật.

Để push thử, hãy tạo một repository riêng trên beta (ví dụ `permahub-smoke`) trong Bucket thử nghiệm, lấy đúng `legacy_owner` của nó, và không push vào repo hiện có nếu repo đó chứa nội dung cần giữ. Ghi tên repository này vào biến `REPO` bên dưới. Tạo metadata record riêng trước; bước đó vẫn chưa tạo refs hay file.

Nếu operator xác nhận đã provision đúng capability trên beta, tạo repo thử riêng, commit một file vô hại rồi thêm remote với **canonical `legacy_owner`** của record:

```bash
git init permahub-smoke
cd permahub-smoke
git switch -c main
printf 'Permahub beta smoke test\n' > README.md
git add README.md
git -c user.name='Permahub tester' -c user.email='tester@example.invalid' commit -m 'Add smoke-test file'
git remote add permahub "permahub://${OWNER}/${REPO}"
git push -u permahub main
```

Sau push thành công, clone URL repository đó vào thư mục khác và kiểm tra commit/file; tạo commit nhỏ, push tiếp và xác nhận pull/fetch cập nhật. Dùng `git fetch permahub` rồi `git log --oneline --all`, hoặc clone mới, để xác minh dữ liệu từ server thay vì chỉ xem working tree gốc. Push bị từ chối không chứng minh thành công một phần; xem lỗi/operation history và hỏi operator trước khi thử lại. Không tạo intent/idempotency key mới để né kết quả chưa rõ.

## 5. Những gì không nên coi là đã chạy ở MVP

- **Bucket/repository metadata:** signed CRUD và query có thể test trên beta; metadata không tự upload Git objects.
- **Git clone:** test read path khi repository có refs và API/helper tương thích; clone rỗng không phải dữ liệu đã được publish.
- **Git push:** chỉ sau khi xác nhận storage/provider policy và native uploader. Code test/fixture không chứng minh live Devnet write.
- **Static Site deploy:** CLI `permahub deploy` hiện trả `NATIVE_ACTIVATION_UNAVAILABLE` trước khi upload; đừng dùng lệnh này để tuyên bố publish Site thành công.
- **Fullstack/Akash:** có thể test metadata/operation states; không xem request được accepted là workload đã chạy. Provider admission, chain transaction, runtime readiness và stop cần capability/evidence riêng.
- **AppForge:** có thể thử draft/release metadata; references không tự tải lên/verify binary, không có nghĩa application đã deployed.

## 6. Kiểm tra tự động an toàn cục bộ

Trong checkout source, lệnh test cô lập HOME và dùng fixtures; chúng không chứng minh rằng beta có provider thật:

```bash
cargo test --workspace --locked
bun run test
bun run test:docs
```

Không chạy script/deploy Cloudflare hoặc migration từ checklist này. Nếu báo lỗi, ghi product/action, error code, thời gian, version và request/operation ID; loại bỏ keys, passphrases, tokens, private source và dữ liệu nhạy cảm trước khi gửi log.
