-- MySQL 8.0+ | Schema tham chiếu cusc-tnkbang/DayHocTrucTuyen
-- Nguồn: DayHocTrucTuyen/wwwroot/Content/SQL/script.sql (nhánh master).
-- Chỉ khởi tạo schema và ba vai trò; không nhập tài khoản/dữ liệu mẫu gốc.
-- Mật khẩu: lưu chuỗi hash do ứng dụng tạo. Ứng dụng tự tạo các mã CHAR.
-- DATETIME(6): ứng dụng nên ghi thời gian UTC nhất quán.
CREATE DATABASE IF NOT EXISTS dayhoctructuyen
    CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

USE dayhoctructuyen;
SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS LoaiND (
    Ma_Loai CHAR(2) PRIMARY KEY,
    Ten_Loai VARCHAR(10) NOT NULL
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS NguoiDung (
    Ma_ND CHAR(7) PRIMARY KEY,
    Ma_Loai CHAR(2),
    Ho_Lot VARCHAR(20),
    Ten VARCHAR(40) NOT NULL,
    Ngay_Sinh DATETIME(6),
    Gioi_Tinh INT,
    SDT VARCHAR(11),
    Email VARCHAR(254) NOT NULL UNIQUE,
    Mat_Khau VARCHAR(255) NOT NULL,
    Img_Avt VARCHAR(100),
    Img_BG VARCHAR(100),
    Trang_Thai BOOLEAN NOT NULL,
    Mo_Ta VARCHAR(300),
    Ngay_Tao DATETIME(6) NOT NULL,
    Bi_Danh VARCHAR(20) UNIQUE,
    FOREIGN KEY (Ma_Loai) REFERENCES LoaiND (Ma_Loai)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS PheDuyet (
    Ma_ND CHAR(7) PRIMARY KEY,
    Ngay_Dang_Ky DATETIME(6) NOT NULL,
    Trang_Thai BOOLEAN NOT NULL,
    Ghi_Chu VARCHAR(200),
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS ViNguoiDung (
    Ma_ND CHAR(7) PRIMARY KEY,
    So_Du DECIMAL(18,2) NOT NULL,
    Ngay_Mo DATETIME(6) NOT NULL,
    Trang_Thai BOOLEAN NOT NULL,
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS GoiNangCap (
    Ma_Goi INT PRIMARY KEY,
    Ten_Goi VARCHAR(10) NOT NULL,
    Gia_Tien DECIMAL(18,2) NOT NULL,
    Hieu_Luc INT NOT NULL,
    Mo_Ta VARCHAR(100)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS TrangThaiNangCap (
    Ma_ND CHAR(7) PRIMARY KEY,
    Ma_Goi INT,
    Ngay_Dang_Ky DATETIME(6) NOT NULL,
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND),
    FOREIGN KEY (Ma_Goi) REFERENCES GoiNangCap (Ma_Goi)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS LichSuGiaoDich (
    Ma_ND CHAR(7) NOT NULL,
    Thoi_Gian DATETIME(6) NOT NULL,
    Thu_Vao BOOLEAN NOT NULL,
    So_Tien DECIMAL(18,2) NOT NULL,
    So_Du DECIMAL(18,2) NOT NULL,
    Ghi_Chu VARCHAR(200) NOT NULL,
    PRIMARY KEY (Ma_ND, Thoi_Gian),
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS YeuCauThanhToan (
    Ma_ND CHAR(7) NOT NULL,
    Loai_Thanh_Toan VARCHAR(20) NOT NULL,
    So_Tai_Khoan VARCHAR(20),
    So_Tien DECIMAL(18,2) NOT NULL,
    Trang_Thai INT NOT NULL,
    Thoi_Gian DATETIME(6) NOT NULL,
    Ghi_Chu VARCHAR(200),
    PRIMARY KEY (Ma_ND, Thoi_Gian),
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS TinNhan (
    ID INT PRIMARY KEY,
    Nguoi_Gui CHAR(7),
    Nguoi_Nhan CHAR(7),
    Thoi_Gian DATETIME(6) NOT NULL,
    Noi_Dung VARCHAR(500) NOT NULL,
    Trang_Thai BOOLEAN NOT NULL,
    FOREIGN KEY (Nguoi_Gui) REFERENCES NguoiDung (Ma_ND),
    FOREIGN KEY (Nguoi_Nhan) REFERENCES NguoiDung (Ma_ND)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS ThichTrang (
    Ma_YT CHAR(15) PRIMARY KEY,
    Nguoi_Dung CHAR(7),
    Nguoi_Thich CHAR(7),
    Thoi_Gian DATETIME(6) NOT NULL,
    FOREIGN KEY (Nguoi_Dung) REFERENCES NguoiDung (Ma_ND),
    FOREIGN KEY (Nguoi_Thich) REFERENCES NguoiDung (Ma_ND)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS XemTrang (
    Ma_XT CHAR(15) PRIMARY KEY,
    Nguoi_Dung CHAR(7),
    Nguoi_Xem CHAR(7),
    Thoi_Gian DATETIME(6) NOT NULL,
    FOREIGN KEY (Nguoi_Dung) REFERENCES NguoiDung (Ma_ND),
    FOREIGN KEY (Nguoi_Xem) REFERENCES NguoiDung (Ma_ND)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS BaoCao (
    Ma_Bao_Cao CHAR(10) PRIMARY KEY,
    Ma_ND CHAR(7),
    Chi_Muc VARCHAR(15) NOT NULL,
    Noi_Dung VARCHAR(150) NOT NULL,
    Ghi_Chu VARCHAR(500),
    Thoi_Gian DATETIME(6) NOT NULL,
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS ThongBao (
    Ma_TB CHAR(5) NOT NULL,
    Ma_ND CHAR(7) NOT NULL,
    Loai_TB VARCHAR(10) NOT NULL,
    Tieu_De VARCHAR(20) NOT NULL,
    Noi_Dung VARCHAR(500),
    Thoi_Gian DATETIME(6) NOT NULL,
    Trang_Thai BOOLEAN NOT NULL,
    Lien_Ket VARCHAR(100),
    PRIMARY KEY (Ma_TB, Ma_ND),
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS LopHoc (
    Ma_Lop CHAR(11) PRIMARY KEY,
    Ma_ND CHAR(7),
    Ngay_Tao DATETIME(6) NOT NULL,
    Ten_Lop VARCHAR(40) NOT NULL,
    Bi_Danh VARCHAR(20) UNIQUE,
    Gia_Tien DECIMAL(18,2) NOT NULL,
    Mo_Ta VARCHAR(300),
    Trang_Thai BOOLEAN NOT NULL,
    Img_Bia VARCHAR(20),
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS Tag (
    Ma_Tag CHAR(5) PRIMARY KEY,
    Ten_Tag VARCHAR(30) NOT NULL
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS LopThuocTag (
    Id INT AUTO_INCREMENT PRIMARY KEY,
    Ma_Tag CHAR(5),
    Ma_Lop CHAR(11),
    FOREIGN KEY (Ma_Tag) REFERENCES Tag (Ma_Tag),
    FOREIGN KEY (Ma_Lop) REFERENCES LopHoc (Ma_Lop)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS DanhGiaLop (
    Ma_DG CHAR(15) PRIMARY KEY,
    Ma_ND CHAR(7),
    Ma_Lop CHAR(11),
    Muc_Do INT NOT NULL,
    Ghi_Chu VARCHAR(500),
    Thoi_Gian DATETIME(6),
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND),
    FOREIGN KEY (Ma_Lop) REFERENCES LopHoc (Ma_Lop)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS LichSuTruyCap (
    Thoi_Gian DATETIME(6) PRIMARY KEY,
    Ma_ND CHAR(7),
    Ma_Lop CHAR(11),
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND),
    FOREIGN KEY (Ma_Lop) REFERENCES LopHoc (Ma_Lop)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS HocSinhThuocLop (
    Ma_ND CHAR(7) NOT NULL,
    Ma_Lop CHAR(11) NOT NULL,
    Ngay_Tham_Gia DATETIME(6) NOT NULL,
    PRIMARY KEY (Ma_ND, Ma_Lop),
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND),
    FOREIGN KEY (Ma_Lop) REFERENCES LopHoc (Ma_Lop)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS BaiDang (
    Ma_Bai CHAR(15) PRIMARY KEY,
    Ma_Lop CHAR(11),
    Ma_ND CHAR(7),
    Thoi_Gian DATETIME(6) NOT NULL,
    Noi_Dung VARCHAR(500),
    Dinh_Kem VARCHAR(1000),
    Trang_Thai BOOLEAN NOT NULL,
    FOREIGN KEY (Ma_Lop) REFERENCES LopHoc (Ma_Lop),
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS Ghim (
    Ma_Bai CHAR(15) PRIMARY KEY,
    Thoi_Gian DATETIME(6) NOT NULL,
    FOREIGN KEY (Ma_Bai) REFERENCES BaiDang (Ma_Bai)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS BinhLuan (
    Ma_Bai CHAR(15) NOT NULL,
    Ma_ND CHAR(7) NOT NULL,
    Thoi_Gian DATETIME(6) NOT NULL,
    Noi_Dung VARCHAR(500),
    Dinh_Kem VARCHAR(1000),
    PRIMARY KEY (Ma_Bai, Ma_ND, Thoi_Gian),
    FOREIGN KEY (Ma_Bai) REFERENCES BaiDang (Ma_Bai),
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS CamXuc (
    Ma_ND CHAR(7) NOT NULL,
    Ma_Bai CHAR(15) NOT NULL,
    Thoi_Gian DATETIME(6) NOT NULL,
    PRIMARY KEY (Ma_ND, Ma_Bai),
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND),
    FOREIGN KEY (Ma_Bai) REFERENCES BaiDang (Ma_Bai)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS PhongThi (
    Ma_Phong CHAR(15) PRIMARY KEY,
    Ma_Lop CHAR(11),
    Ten_Phong VARCHAR(50) NOT NULL,
    Ngay_Tao DATETIME(6) NOT NULL,
    Mat_Khau VARCHAR(255),
    Ngay_Mo DATETIME(6) NOT NULL,
    Ngay_Dong DATETIME(6) NOT NULL,
    Luot_Thi INT NOT NULL,
    Xem_Lai BOOLEAN NOT NULL,
    Thoi_Luong INT NOT NULL,
    FOREIGN KEY (Ma_Lop) REFERENCES LopHoc (Ma_Lop)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS BiCamThi (
    Ma_ND CHAR(7) NOT NULL,
    Ma_Phong CHAR(15) NOT NULL,
    Ly_Do VARCHAR(100),
    PRIMARY KEY (Ma_ND, Ma_Phong),
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND),
    FOREIGN KEY (Ma_Phong) REFERENCES PhongThi (Ma_Phong)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS CauHoiThi (
    STT INT NOT NULL,
    Ma_Phong CHAR(15) NOT NULL,
    Cau_Hoi VARCHAR(500) NOT NULL,
    Loi_Giai VARCHAR(100) NOT NULL,
    Dap_An VARCHAR(500) NOT NULL,
    PRIMARY KEY (STT, Ma_Phong),
    FOREIGN KEY (Ma_Phong) REFERENCES PhongThi (Ma_Phong)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS CauTraLoi (
    STT INT NOT NULL,
    Ma_Phong CHAR(15) NOT NULL,
    Ma_ND CHAR(7) NOT NULL,
    Lan_Thu INT NOT NULL,
    Dap_An VARCHAR(500) NOT NULL,
    PRIMARY KEY (STT, Ma_Phong, Ma_ND, Lan_Thu),
    FOREIGN KEY (STT, Ma_Phong) REFERENCES CauHoiThi (STT, Ma_Phong),
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS ThoiGianLamBai (
    Ma_ND CHAR(7) NOT NULL,
    Ma_Phong CHAR(15) NOT NULL,
    Lan_Thu INT NOT NULL,
    Bat_Dau DATETIME(6) NOT NULL,
    Ket_Thuc DATETIME(6),
    PRIMARY KEY (Ma_ND, Ma_Phong, Lan_Thu),
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND),
    FOREIGN KEY (Ma_Phong) REFERENCES PhongThi (Ma_Phong)
) ENGINE = InnoDB;

-- Vai trò theo mã của repo. Chạy lại giữ nguyên các vai trò đã có.
INSERT INTO LoaiND (Ma_Loai, Ten_Loai)
VALUES ('01', 'Admin'), ('02', 'Giáo viên'), ('03', 'Học sinh')
ON DUPLICATE KEY UPDATE Ma_Loai = LoaiND.Ma_Loai;
