---
title: "Bắt đầu với Permahub"
description: "Cài CLI, bảo vệ danh tính và kết nối workspace bằng tiếng Việt."
section: "Getting started"
order: 3
---

## 1. Cài CLI

Permahub CLI hiện được cài từ mã nguồn. Cần có Bash, Git, Bun và Rust/Cargo:

```bash
git clone https://github.com/permahub-click/permahub.git
cd permahub
bash scripts/install-local.sh
export PATH="$HOME/.local/bin:$PATH"
```

Lệnh cài đặt tạo `permahub` và `git-remote-permahub` trong `~/.local/bin`.

## 2. Tạo và sao lưu danh tính

Khóa mới được mã hóa bằng mật khẩu. Nhập mật khẩu qua prompt ẩn trong Bash, không ghi mật khẩu trực tiếp vào lệnh:

```bash
read -r -s -p 'Permahub key passphrase: ' PERMAHUB_KEY_PASSPHRASE
printf '\n'
export PERMAHUB_KEY_PASSPHRASE
permahub init
unset PERMAHUB_KEY_PASSPHRASE
```

Lưu địa chỉ công khai `ed25519:…` và sao lưu an toàn cả `~/.permahub/key.json`, `~/.permahub/upload-key.json` cùng mật khẩu. Hai tệp có mục đích khác nhau; chỉ `key.json` dùng để ký thao tác tài khoản. Không đưa khóa, mật khẩu hoặc dữ liệu riêng tư vào Git hay nội dung tải lên.

## 3. Kết nối workspace

Mở dashboard, chọn **Sign in** để tạo danh tính thiết bị hoặc **Load signing key** để dùng khóa CLI. Kết nối hoặc tạo tài khoản, chọn workspace rồi tạo project cho sản phẩm cần dùng. Project và tài nguyên metadata được tạo qua các bước ký riêng; tạo metadata không đồng nghĩa tải nội dung hay chạy dịch vụ.

## 4. Chọn sản phẩm

- **Bucket:** tạo kho Git riêng, sao chép Clone URL rồi dùng Git để clone/push. Quyền riêng tư được kiểm soát bằng access policy.
- **Static Sites:** ghi nhận generation tham chiếu nội dung, xác minh, tạo release rồi kích hoạt channel. Tải thư mục local trực tiếp hiện chưa khả dụng.
- **Fullstack:** khai báo image OCI gắn digest và chỉ yêu cầu Preview khi policy/capability cho phép. Preview chạy trên Akash Sandbox, không dành cho production.
- **AppForge:** quản lý metadata, manifest, tham chiếu artifact và release bất biến; ghi tham chiếu không chứng minh bytes tồn tại.

Storage, build, xác minh, routing và compute cần capability được cấu hình cho installation. Xem [Usage & operations](/docs/operations/) để phân biệt request được chấp nhận với kết quả đã quan sát.

## Giữ an toàn

Chỉ dùng dữ liệu thử nghiệm không nhạy cảm trên installation chưa được xác nhận cho production. Tự giữ bản sao độc lập. Xóa metadata không xóa dữ liệu đã gửi tới nhà cung cấp lưu trữ.
