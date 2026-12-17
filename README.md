# Dạy Học Trực Tuyến

Cổng học tập tiếng Việt dùng Node.js, Express và MySQL 8. Các luồng học sinh, giáo viên và quản trị viên được triển khai dựa trên [repository Dạy Học Trực Tuyến](https://github.com/cusc-tnkbang/DayHocTrucTuyen).

## Chạy trên Windows

Yêu cầu Node.js 22.1 trở lên và MySQL 8.0.19 trở lên.

1. Bật dịch vụ MySQL. Nếu máy chưa có cơ sở dữ liệu `dayhoctructuyen`, mở và chạy [sql/schema.sql](sql/schema.sql) trong MySQL Workbench. Script tạo các bảng cần thiết và ba vai trò mặc định.
2. Mở `.env` trong thư mục dự án và điền `DB_PASSWORD` của tài khoản MySQL. Đổi `DB_USER` nếu bạn dùng tài khoản khác. Nếu chưa có `.env`, sao chép từ `.env.example`. Mặc định ứng dụng dùng `127.0.0.1:3306/dayhoctructuyen`.
3. Cài thư viện, cập nhật schema và chạy ứng dụng trong PowerShell. Lệnh cập nhật thêm các bảng của phiên bản hiện tại vào cơ sở dữ liệu đang dùng.

   ```powershell
   npm.cmd ci
   npm.cmd run db:migrate
   npm.cmd start
   ```

4. Mở [http://127.0.0.1:3000](http://127.0.0.1:3000). [Trang kiểm tra kết nối](http://127.0.0.1:3000/health) trả về `{"status":"ok","database":"dayhoctructuyen"}` khi Express bắt tay và truy vấn được MySQL. Mã HTTP 503 cho biết cần kiểm tra dịch vụ MySQL, tài khoản và tên cơ sở dữ liệu trong `.env`.

## Tạo quản trị viên

Thêm `ADMIN_EMAIL` và `ADMIN_PASSWORD` vào `.env`. Mật khẩu có ít nhất 8 ký tự. Chạy `npm.cmd run admin:create`, rồi xóa hai dòng cấu hình này. Đăng nhập bằng tài khoản vừa tạo và vào **Quản trị** để duyệt yêu cầu đăng ký của giáo viên.

## Các chức năng

- **Tài khoản và cộng đồng.** Đăng ký bằng email yêu cầu mã OTP 6 số có hiệu lực 10 phút. Học sinh có thể đăng nhập sau khi xác nhận. Giáo viên chờ quản trị viên duyệt sau khi xác nhận. Có hồ sơ, đổi mật khẩu, ảnh đại diện và ảnh bìa, tin nhắn riêng và thông báo.
- **Lớp học.** Lọc theo chủ đề, đề xuất lớp, lớp miễn phí và có học phí, thảo luận, bình luận, ghim bài, cảm xúc, đánh giá, báo cáo và thống kê hoạt động. Thành viên có thể đính kèm PDF, PNG hoặc JPEG, tối đa 3 tệp và tổng dung lượng 4 MiB mỗi lượt gửi.
- **Kiểm tra.** Lịch mở và đóng, mật khẩu phòng, số lần thi, tự lưu bài, tự chấm, xem lại kết quả và quản lý quyền dự thi.
- **Ví học tập.** Lịch sử giao dịch, yêu cầu nạp/rút, đối soát thủ công và gói nâng cấp. Người học trả học phí từ số dư ví.
- **Quản trị.** Duyệt giáo viên, khóa/mở tài khoản và lớp, xử lý báo cáo và đối soát ví.

Phiên đăng nhập được giữ trong bộ nhớ của tiến trình Express. Tin nhắn và thông báo tự cập nhật khi trang tương ứng đang mở.

## Tích hợp tùy chọn

Đặt `APP_ORIGIN` thành địa chỉ gốc của web, ví dụ `http://127.0.0.1:3000`. Xem các biến cấu hình trong [.env.example](.env.example).

- **Google.** Điền `GOOGLE_CLIENT_ID` và `GOOGLE_CLIENT_SECRET`. Đăng ký URL chuyển hướng `APP_ORIGIN/api/auth/google/callback` trong ứng dụng OAuth. Tài khoản đã đăng ký bằng email có thể đăng nhập bằng mật khẩu trước rồi liên kết Google trong **Hồ sơ**. [Tài liệu Google](https://developers.google.com/identity/protocols/oauth2/web-server)
- **Email xác nhận và khôi phục.** Trên Railway Hobby, thêm `RESEND_API_KEY` và `RESEND_FROM` vào Variables của service web. Tạo khóa có quyền gửi email trong Resend và đặt `RESEND_FROM` thành địa chỉ thuộc tên miền đã xác minh. Địa chỉ `onboarding@resend.dev` dùng để gửi thử đến email đăng ký tài khoản Resend. Khi chạy ở môi trường hỗ trợ SMTP, có thể dùng các biến `SMTP_*`. Ứng dụng ưu tiên Resend khi đã có đủ hai biến. Liên kết đặt lại dùng một lần và có hiệu lực 30 phút. [Cấu hình API key](https://resend.com/docs/dashboard/api-keys/introduction) · [Địa chỉ gửi thử](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain)
- **MoMo.** Điền bộ khóa đối tác của môi trường thử nghiệm và `MOMO_IPN_URL` với đường dẫn HTTPS công khai `/api/payments/momo/ipn`. Ở chế độ mặc định `test`, giao dịch hợp lệ hiện trạng thái xác nhận trong ví. Khoản nạp vào số dư khả dụng cần giao dịch đã ký từ môi trường `production`. [Tài liệu MoMo](https://developers.momo.vn/v3/docs/payment/onboarding/integration-process/)

Với đối soát thủ công, người dùng gửi mã giao dịch đã chuyển. Quản trị viên đối chiếu khoản nạp hoặc thực hiện chuyển khoản rút trước khi duyệt yêu cầu trong **Quản trị → Đối soát ví**.

Ảnh trang chủ của Green Chameleon. [Unsplash](https://unsplash.com/@craftedbygc)
