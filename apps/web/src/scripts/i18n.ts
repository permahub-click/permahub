const translations: Record<string, string> = {
  'Deploy from Bucket Git': 'Triển khai từ Bucket Git', 'Source Bucket': 'Bucket nguồn',
  'Source branch': 'Nhánh nguồn', 'Destination Static Site': 'Static Site đích',
  'Destination Fullstack service': 'Dịch vụ Fullstack đích',
  'Import compiled files from Bucket': 'Nhập file đã build từ Bucket',
  'Built site asset references (JSON array)': 'Tham chiếu file website đã build (mảng JSON)',
  'Verify, publish and activate Site release': 'Xác minh, phát hành và kích hoạt Site',
  'Register release / request Preview': 'Đăng ký bản phát hành / yêu cầu Preview',
  'Check out this exact commit locally': 'Checkout đúng commit này trên máy',
  'Copy checkout command': 'Sao chép lệnh checkout',
  'Domains': 'Tên miền', 'Active deployment': 'Triển khai đang hoạt động',
  'Deployment history': 'Lịch sử các lần triển khai', 'View deployments ↗': 'Xem triển khai ↗',
  'Observed running previews': 'Bản xem trước đang chạy đã xác minh',
  'Browse repository code': 'Duyệt mã nguồn', 'All repositories': 'Tất cả kho',
  'Clone repository': 'Sao chép kho', 'Name': 'Tên', 'Type': 'Loại', 'Folder': 'Thư mục tệp',
  'Runtime and secrets': 'Môi trường chạy và biến bí mật', 'Bindings': 'Liên kết',
  'Deployments and builds': 'Triển khai và build',
  'Sort resources': 'Sắp xếp tài nguyên', 'Last updated': 'Cập nhật gần nhất', 'Name A–Z': 'Tên A–Z', 'Visit site': 'Mở trang web',
  'Release metadata': 'Siêu dữ liệu bản phát hành', 'Artifact references': 'Tham chiếu hiện vật',
  'Folders': 'Thư mục', 'Find in folder': 'Tìm trong thư mục', 'Repository path': 'Đường dẫn kho',
  'Project explorer': 'Cấu trúc dự án', 'Open project': 'Mở dự án', 'No matching projects.': 'Không có dự án phù hợp.',
  'Deployments': 'Lịch sử triển khai', 'Domains and channels': 'Tên miền và kênh', 'Workloads': 'Tác vụ chạy',
  'Project deployment links': 'Liên kết triển khai của dự án', 'Storage generations': 'Các thế hệ lưu trữ',
  'Resource history and evidence': 'Lịch sử và bằng chứng tài nguyên', 'Read-only folders from manifest paths.': 'Thư mục chỉ đọc theo đường dẫn trong manifest.',
  'No artifact references.': 'Không có tham chiếu hiện vật.', 'Manifest unavailable.': 'Manifest không khả dụng.',
  'Overview': 'Tổng quan', 'Bucket': 'Bucket', 'Static Sites': 'Trang tĩnh', 'Fullstack': 'Fullstack', 'AppForge': 'AppForge',
  'Activity': 'Hoạt động', 'Usage': 'Mức sử dụng', 'Settings': 'Cài đặt', 'Workspace': 'Workspace', 'Products': 'Sản phẩm',
  'Your workspace': 'Workspace của bạn', 'Connect your identity': 'Kết nối danh tính', 'Connect workspace': 'Kết nối workspace',
  'Create project': 'Tạo project', 'Find a resource or jump to…': 'Tìm tài nguyên hoặc mở nhanh…', 'Search your workspace…': 'Tìm trong workspace…',
  'Quickstart & docs': 'Bắt đầu & tài liệu', 'Load signing key': 'Tải khóa ký', 'Manage signing key': 'Quản lý khóa ký',
  'Your resources': 'Tài nguyên của bạn', 'All four products, together': 'Tất cả sản phẩm tại một nơi', 'Continue building': 'Tiếp tục công việc',
  'Your recent resources': 'Tài nguyên gần đây', 'Needs your attention': 'Cần bạn chú ý', 'Workspace projects': 'Project trong workspace',
  'What are you building?': 'Bạn đang xây dựng gì?', 'Built around your next step': 'Bắt đầu từ bước tiếp theo',
  'Store files & Git': 'Lưu tệp và Git', 'Publish a website': 'Xuất bản website', 'Run a Preview': 'Chạy bản xem trước', 'Version an application': 'Quản lý phiên bản ứng dụng',
  'Manage Bucket': 'Quản lý Bucket', 'Manage Site': 'Quản lý Site', 'Manage Fullstack service': 'Quản lý dịch vụ Fullstack', 'Manage application': 'Quản lý ứng dụng',
  'Personal buckets': 'Bucket cá nhân', 'Refresh personal buckets': 'Làm mới bucket cá nhân', 'Create a personal bucket': 'Tạo bucket cá nhân',
  'Git repositories': 'Kho Git', 'Public owner scope': 'Phạm vi chủ sở hữu công khai', 'Commit history': 'Lịch sử commit', 'Files': 'Tệp', 'Back to root': 'Về thư mục gốc',
  'Releases': 'Bản phát hành', 'Activation history': 'Lịch sử kích hoạt', 'Site bindings': 'Liên kết Site', 'Legacy records preserved': 'Bản ghi cũ được giữ nguyên',
  'Account usage and reservations': 'Mức sử dụng và tài nguyên đặt trước', 'Refresh usage': 'Làm mới mức sử dụng', 'Account activity': 'Hoạt động tài khoản',
  'Refresh activity': 'Làm mới hoạt động', 'Operations': 'Tác vụ', 'Refresh operations': 'Làm mới tác vụ', 'Load more activity': 'Tải thêm hoạt động', 'Load more operations': 'Tải thêm tác vụ',
  'Appearance': 'Giao diện', 'Color theme': 'Chủ đề màu', 'System': 'Theo hệ thống', 'Light': 'Sáng', 'Dark': 'Tối',
  'Account on this device': 'Tài khoản trên thiết bị này', 'Sign in': 'Đăng nhập', 'Access and invitations': 'Quyền truy cập và lời mời',
  'Account recovery (1-of-1 · 14-day timelock)': 'Khôi phục tài khoản (1-of-1 · chờ 14 ngày)', 'Recently deleted': 'Đã xóa gần đây',
  'Refresh workspace': 'Làm mới workspace', 'Disconnect account': 'Ngắt kết nối tài khoản', 'Close': 'Đóng', 'Close menu': 'Đóng menu',
  'Refresh deleted resources': 'Làm mới tài nguyên đã xóa', 'Create metadata': 'Tạo metadata', 'Connect your account to query usage.': 'Kết nối tài khoản để xem mức sử dụng.',
  'Connect your account to query activity.': 'Kết nối tài khoản để xem hoạt động.', 'Connect your account to query operations.': 'Kết nối tài khoản để xem tác vụ.',
  'Create a project for the product you need': 'Tạo project cho sản phẩm bạn cần', 'Your account, on this device': 'Tài khoản của bạn trên thiết bị này',
};

const picker = document.querySelector<HTMLSelectElement>('#language-select');
const inverse = Object.fromEntries(Object.entries(translations).map(([en, vi]) => [vi, en]));
let language = 'en';
function localized(value: string): string {
  const trim = value.trim();
  const dictionary = language === 'vi' ? translations : inverse;
  const next = Object.hasOwn(dictionary, trim) ? dictionary[trim] : undefined;
  return next === undefined ? value : value.replace(trim, next);
}
function translateText(node: Text): void {
  if (node.parentElement?.closest('script,style,textarea,code,pre,[translate=no]')) return;
  const next = localized(node.data);
  // Even assigning the same value queues another characterData notification.
  if (next !== node.data) node.data = next;
}
function translate(root: Node = document): void {
  if (root instanceof Text) {
    translateText(root);
    return;
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  for (const node of nodes) translateText(node);
  if (root instanceof Element) {
    for (const el of [root, ...root.querySelectorAll<HTMLElement>('[aria-label],[title],[placeholder]')]) {
      for (const attr of ['aria-label', 'title', 'placeholder']) {
        const value = el.getAttribute(attr);
        if (value === null) continue;
        const next = localized(value);
        if (next !== value) el.setAttribute(attr, next);
      }
    }
  }
}
try { language = localStorage.getItem('permahub-language') === 'vi' ? 'vi' : 'en'; } catch { /* English is the default. */ }
if (picker) {
  picker.value = language;
  picker.addEventListener('change', () => {
    language = picker.value === 'vi' ? 'vi' : 'en';
    try { localStorage.setItem('permahub-language', language); } catch { /* The choice applies to this page. */ }
    translate();
    document.documentElement.lang = language;
  });
}
document.documentElement.lang = language;
translate();
new MutationObserver(records => {
  for (const record of records) {
    if (record.type === 'characterData') {
      if (record.target instanceof Text) translateText(record.target);
    } else {
      for (const node of record.addedNodes) translate(node);
    }
  }
}).observe(document.body, { subtree: true, childList: true, characterData: true });
