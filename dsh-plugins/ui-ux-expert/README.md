# UI/UX Expert cho DSH

Plugin bổ sung preset **UI/UX Expert** và skill **ui-ux-expert** cho DeepSeek Harness. Hỗ trợ review giao diện, thiết kế luồng, design system, responsive, accessibility, nội dung UX và triển khai cải tiến frontend.

## Dùng ngay

**Chuyên gia trong cuộc trò chuyện mới:** mở cuộc trò chuyện mới, chọn **UI/UX Expert** trong bộ chọn agent preset, rồi gửi yêu cầu. Preset cung cấp vai trò chuyên gia cùng công cụ đọc/sửa mã, shell, tìm kiếm tệp, web khi khả dụng, quản lý công việc và xuất tệp. Nó giữ cơ chế quyền của phiên.

**Dùng trong cuộc trò chuyện hiện tại:** yêu cầu agent tải skill, ví dụ:

> Dùng skill ui-ux-expert để review luồng đăng ký trong dự án. Ưu tiên mobile và accessibility. Báo cáo theo mức P0–P3, có bằng chứng và tiêu chí kiểm chứng; chỉ review.

Các yêu cầu khác:

> Thiết kế luồng onboarding 3 bước cho sản phẩm này. Dùng component và token hiện có; mô tả responsive, trạng thái lỗi và cách kiểm chứng.

> Dùng ui-ux-expert để cải thiện form đăng ký trong dự án: nhãn dễ hiểu, bàn phím, lỗi từng trường và mobile. Triển khai và chạy các kiểm tra phù hợp.

Nếu danh sách preset đang mở chưa cập nhật, đóng/mở lại bộ chọn hoặc tải lại trang DSH hiện tại. Phiên đã bắt đầu giữ preset đã chọn; tạo phiên mới để dùng vai trò chuyên gia đầy đủ.

## Cách chuyên gia làm việc

- Phân biệt yêu cầu **review**, **thiết kế** và **triển khai**; tải skill không tự cho phép chỉnh sửa dự án.
- Kiểm tra tác vụ chính, khả năng tìm thấy hành động, bố cục, typography, copy, mobile, keyboard, trạng thái và phục hồi lỗi.
- Tái dùng design tokens và component thật của dự án.
- Mỗi finding có vị trí, bằng chứng, tác động, ưu tiên P0–P3, đề xuất và điều kiện đạt.
- Phân biệt quan sát trực tiếp, suy luận từ mã và giả thuyết chưa kiểm chứng.
- Tham chiếu WCAG 2.2 AA với ngưỡng và ngoại lệ cụ thể; không tạo điểm UX tùy ý hay cam kết chứng nhận accessibility.

## Yêu cầu và giới hạn

- Dành cho DSH `>=0.2.2-rc.5 <0.3.0`; xác minh trên `0.2.2-rc.5`.
- Dùng model, công cụ web và quyền được cấu hình trong DSH. Không cần API key riêng; không có dependency tải thêm hay install script.
- Plugin đăng ký hướng dẫn và preset; không tự thu thập dữ liệu hay gọi model nền. Khi dùng, agent làm việc qua model và công cụ của DSH như bình thường.
- Không kèm browser automation hoặc tích hợp Figma. Khi không có công cụ điều khiển trình duyệt, chuyên gia review mã/ảnh và ghi rõ phần hiển thị, tương tác hoặc assistive technology chưa kiểm chứng. Screenshot chỉ chứng minh trạng thái đã chụp.
- Tắt toàn bộ bundle trong **Plugins** để gỡ skill và preset khỏi lựa chọn mới. Agent đang chạy giữ revision preset cũ; skill dùng chung ngừng được cung cấp khi plugin đăng ký skill bị tắt.
- Cài từ thư mục local dùng liên kết tới mã nguồn. Giữ thư mục này tại chỗ sau khi cài.

## Cấu trúc

- `cordis.patch.yml`: khai báo plugin skill dùng chung và preset riêng.
- `index.js`: đăng ký skill theo vòng đời Cordis.
- `skills/ui-ux-expert/SKILL.md`: quy trình làm việc; `references/` chứa checklist và mẫu bàn giao đọc khi cần.
- `locale/en.json`, `locale/vi.json`: thông tin hiển thị; icon SVG nguyên bản theo giấy phép MIT.

Để cài lại từ một bản sao, dùng **Plugins → Add plugin** và chọn thư mục package này. Thao tác cài áp dụng cho profile DSH hiện tại.

## Kiểm tra dành cho người phát triển

Trong shell do DSH cung cấp, tại thư mục package:

```sh
node --check index.js
npm test
```

Bộ kiểm tra dùng các package của bản DSH đang chạy qua `DSH_INSTALL_DIR`, không cài thêm dependency. Nó kiểm tra đăng ký/tải/gỡ skill với registry thật, các tài nguyên tham chiếu, persona và khả năng phân giải các plugin trong preset. Kiểm tra tự động không thay thế xác minh trực quan trên ứng dụng thật.
