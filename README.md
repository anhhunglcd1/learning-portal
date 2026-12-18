# Dạy Học Trực Tuyến

Cổng học tập tiếng Việt dùng Node.js, Express và MySQL 8. Các luồng học sinh, giáo viên và quản trị viên được triển khai dựa trên [repository Dạy Học Trực Tuyến](https://github.com/cusc-tnkbang/DayHocTrucTuyen).

## Chạy trên Windows

Yêu cầu Node.js 22.1 trở lên và MySQL 8.0.19 trở lên.

1. Bật dịch vụ MySQL. Nếu máy chưa có cơ sở dữ liệu `dayhoctructuyen`, mở và chạy [sql/schema.sql](sql/schema.sql) trong MySQL Workbench. Script tạo các bảng cần thiết và ba vai trò mặc định.
2. Mở `.env` trong thư mục dự án và điền `DB_PASSWORD` của tài khoản MySQL. Đổi `DB_USER` nếu bạn dùng tài khoản khác. Nếu chưa có `.env`, sao chép từ `.env.example`. Mặc định ứng dụng dùng `127.0.0.1:3306/dayhoctructuyen`.
3. Cài thư viện và chạy ứng dụng trong PowerShell. Lệnh `npm.cmd start` cập nhật các bảng bổ sung trước khi mở web.

   ```powershell
   npm.cmd ci
   npm.cmd start
   ```

4. Mở [http://127.0.0.1:3000](http://127.0.0.1:3000). [Trang kiểm tra kết nối](http://127.0.0.1:3000/health) trả về `{"status":"ok","database":"dayhoctructuyen"}` khi Express bắt tay và truy vấn được MySQL. Mã HTTP 503 cho biết cần kiểm tra dịch vụ MySQL, tài khoản và tên cơ sở dữ liệu trong `.env`.

## Tạo quản trị viên

Thêm `ADMIN_EMAIL` và `ADMIN_PASSWORD` vào `.env`. Mật khẩu cần ít nhất 8 ký tự, gồm chữ hoa, chữ thường và ký tự đặc biệt. Chạy `npm.cmd run admin:create`, rồi xóa hai dòng cấu hình này. Đăng nhập bằng tài khoản vừa tạo và vào **Quản trị** để duyệt yêu cầu đăng ký của giáo viên.

## Các chức năng

- **Tài khoản và cộng đồng.** Đăng ký bằng email yêu cầu mã OTP 6 số có hiệu lực 10 phút. Học sinh có thể đăng nhập sau khi xác nhận. Giáo viên chờ quản trị viên duyệt sau khi xác nhận. Có hồ sơ, đổi mật khẩu, ảnh đại diện và ảnh bìa, tin nhắn riêng và thông báo.
- **Lớp học miễn phí.** Lọc theo chủ đề, đề xuất lớp, thảo luận, bình luận, ghim bài, cảm xúc, đánh giá, báo cáo và thống kê hoạt động. Thành viên có thể đính kèm PDF, PNG hoặc JPEG, tối đa 3 tệp và tổng dung lượng 4 MiB mỗi lượt gửi.
- **Chương học.** Quản trị viên có thể chọn một giáo viên đang hoạt động khi tạo lớp. Quản trị viên và giáo viên phụ trách tạo chương, thêm tài liệu PDF tối đa 4 MiB mỗi tệp hoặc liên kết YouTube. Học viên đã tham gia lớp có thể tải PDF và xem video.
- **Video bài học.** Quản trị viên mở một lớp để thêm hoặc gỡ video YouTube. Giáo viên phụ trách và học viên đã tham gia có thể xem video trong lớp.
- **Kiểm tra.** Lịch mở và đóng, mật khẩu phòng, số lần thi, tự lưu bài, tự chấm, xem lại kết quả và quản lý quyền dự thi.
- **Quản trị.** Duyệt giáo viên, đổi vai trò giữa học sinh và giáo viên, khóa hoặc mở tài khoản và lớp, xử lý báo cáo. Khi chuyển giáo viên thành học sinh, các lớp họ phụ trách được giao cho quản trị viên xác nhận thay đổi.

Phiên đăng nhập được giữ trong bộ nhớ của tiến trình Express. Tin nhắn và thông báo tự cập nhật khi trang tương ứng đang mở.

## Tích hợp tùy chọn

Đặt `APP_ORIGIN` thành địa chỉ gốc của web, ví dụ `http://127.0.0.1:3000`. Xem các biến cấu hình trong [.env.example](.env.example).

- **Google.** Điền `GOOGLE_CLIENT_ID` và `GOOGLE_CLIENT_SECRET`. Đăng ký URL chuyển hướng `APP_ORIGIN/api/auth/google/callback` trong ứng dụng OAuth. Tài khoản đã đăng ký bằng email có thể đăng nhập bằng mật khẩu trước rồi liên kết Google trong **Hồ sơ**. [Tài liệu Google](https://developers.google.com/identity/protocols/oauth2/web-server)
- **Email xác nhận và khôi phục qua Resend.** Đặt `RESEND_API_KEY` và `RESEND_FROM` trong Variables của service web. Dùng địa chỉ thuộc tên miền đã xác minh để gửi cho học viên. Địa chỉ `onboarding@resend.dev` gửi thử đến email đăng ký tài khoản Resend. Khi môi trường hỗ trợ SMTP, có thể dùng các biến `SMTP_*`. [Cấu hình API key](https://resend.com/docs/dashboard/api-keys/introduction) · [Địa chỉ gửi thử](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain)

### Gửi email qua Google Apps Script

Web có thể dùng Google Apps Script để gửi OTP đăng ký và liên kết đặt lại mật khẩu từ Gmail. Khi cấu hình đủ hai biến bên dưới, web ưu tiên Apps Script, sau đó đến Resend và SMTP nếu Apps Script chưa được cấu hình.

1. Tạo dự án trong [Google Apps Script](https://script.google.com/). Dán toàn bộ nội dung [scripts/google-mail-relay.gs](scripts/google-mail-relay.gs) vào `Code.gs` và lưu.
2. Chạy lệnh sau trong PowerShell để tạo một khóa ngẫu nhiên và chép vào clipboard.

   ```powershell
   $mailWebhookSecret = node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   $mailWebhookSecret | Set-Clipboard
   ```

3. Trong Apps Script, mở **Project Settings → Script properties → Add script property**. Đặt tên `MAIL_WEBHOOK_SECRET`, dán khóa vừa tạo vào ô **Value** và lưu. [Tài liệu Script properties](https://developers.google.com/apps-script/guides/properties#manage_script_properties_manually)
4. Chọn **Deploy → New deployment → Web app**. Đặt **Execute as** là **Me** và **Who has access** là **Anyone** để Railway có thể gọi qua HTTPS. Script chỉ gửi email khi chữ ký của yêu cầu khớp với khóa đã lưu. Bấm **Deploy**, cấp quyền gửi thư bằng tài khoản Gmail của bạn và sao chép URL kết thúc bằng `/exec`. [Tài liệu Web Apps](https://developers.google.com/apps-script/guides/web)
5. Trong **Railway → learning-portal → Variables**, thêm `MAIL_WEBHOOK_URL` bằng URL vừa sao chép. Chạy lại `$mailWebhookSecret | Set-Clipboard` trong cùng cửa sổ PowerShell, rồi dán khóa vào biến `MAIL_WEBHOOK_SECRET`. Đặt `APP_ORIGIN` thành `https://learningportal.up.railway.app` để đường dẫn khôi phục mở đúng web. Bấm **Deploy**. Khóa chỉ cần được lưu trong Script Properties và Railway Variables. [Tài liệu Railway](https://docs.railway.com/variables)
6. Thử đăng ký bằng một địa chỉ bạn kiểm soát và kiểm tra hộp thư. Tài khoản Gmail cá nhân có hạn mức Apps Script là 100 người nhận mỗi ngày. [Hạn mức Apps Script](https://developers.google.com/apps-script/guides/services/quotas)

Ảnh trang chủ của Green Chameleon. [Unsplash](https://unsplash.com/@craftedbygc)
