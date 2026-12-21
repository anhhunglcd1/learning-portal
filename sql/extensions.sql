CREATE TABLE IF NOT EXISTS WalletDepositReference (
    ReferenceCode VARCHAR(20) PRIMARY KEY,
    Ma_ND CHAR(7) NOT NULL,
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS MomoWalletOrder (
    OrderId VARCHAR(50) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    Ma_ND CHAR(7) NOT NULL,
    Amount BIGINT UNSIGNED NOT NULL,
    Environment ENUM('test', 'production') NOT NULL,
    PaidAt DATETIME(6) NULL,
    ProviderTransaction VARCHAR(30) CHARACTER SET ascii COLLATE ascii_bin,
    CreatedAt DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    UNIQUE KEY uq_momo_provider (Environment, ProviderTransaction),
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS PasswordReset (
    Ma_ND CHAR(7) PRIMARY KEY,
    TokenHash BINARY(32) NOT NULL UNIQUE,
    ExpiresAt DATETIME(6) NOT NULL,
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND) ON DELETE CASCADE
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS RegistrationVerification (
    Email VARCHAR(254) PRIMARY KEY,
    ChallengeHash BINARY(32) NOT NULL,
    CodeHash BINARY(32) NOT NULL,
    FailedAttempts TINYINT UNSIGNED NOT NULL DEFAULT 0,
    SendCount TINYINT UNSIGNED NOT NULL DEFAULT 1,
    SentAt DATETIME(6) NOT NULL,
    ExpiresAt DATETIME(6) NOT NULL,
    INDEX idx_registration_verification_expiry (ExpiresAt)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS GoogleIdentity (
    Subject VARCHAR(255) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    Ma_ND CHAR(7) NOT NULL UNIQUE,
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND) ON DELETE CASCADE
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS WalletOperation (
    Ma_ND CHAR(7) NOT NULL,
    RequestId CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    Kind ENUM('withdrawal', 'subscription') NOT NULL,
    Fingerprint BINARY(32) NOT NULL,
    Completed BOOLEAN NOT NULL DEFAULT 0,
    CreatedAt DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
    PRIMARY KEY (Ma_ND, RequestId),
    FOREIGN KEY (Ma_ND) REFERENCES NguoiDung (Ma_ND)
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS ClassVideo (
    Id CHAR(16) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    Ma_Lop CHAR(11) NOT NULL,
    Title VARCHAR(120) NOT NULL,
    YouTubeId CHAR(11) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    CreatedAt DATETIME(6) NOT NULL,
    UNIQUE KEY uq_class_video_youtube (Ma_Lop, YouTubeId),
    KEY idx_class_video_created (Ma_Lop, CreatedAt, Id),
    FOREIGN KEY (Ma_Lop) REFERENCES LopHoc (Ma_Lop) ON DELETE CASCADE
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS ClassChapter (
    Id CHAR(16) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    Ma_Lop CHAR(11) NOT NULL,
    Title VARCHAR(120) NOT NULL,
    CreatedAt DATETIME(6) NOT NULL,
    KEY idx_class_chapter_created (Ma_Lop, CreatedAt, Id),
    FOREIGN KEY (Ma_Lop) REFERENCES LopHoc (Ma_Lop) ON DELETE CASCADE
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS ChapterMaterial (
    Id CHAR(16) CHARACTER SET ascii COLLATE ascii_bin PRIMARY KEY,
    ChapterId CHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    Title VARCHAR(120) NOT NULL,
    MaterialType ENUM('pdf', 'video') NOT NULL,
    YouTubeId CHAR(11) CHARACTER SET ascii COLLATE ascii_bin,
    FileName VARCHAR(90),
    FileContent MEDIUMBLOB,
    CreatedAt DATETIME(6) NOT NULL,
    UNIQUE KEY uq_chapter_material_youtube (ChapterId, YouTubeId),
    KEY idx_chapter_material_created (ChapterId, CreatedAt, Id),
    FOREIGN KEY (ChapterId) REFERENCES ClassChapter (Id) ON DELETE CASCADE,
    CHECK (
        (MaterialType = 'pdf' AND FileName IS NOT NULL AND FileContent IS NOT NULL AND YouTubeId IS NULL)
        OR (MaterialType = 'video' AND YouTubeId IS NOT NULL AND FileName IS NULL AND FileContent IS NULL)
    )
) ENGINE = InnoDB;

CREATE TABLE IF NOT EXISTS ExamChapter (
    Ma_Phong CHAR(15) PRIMARY KEY,
    ChapterId CHAR(16) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
    FOREIGN KEY (Ma_Phong) REFERENCES PhongThi (Ma_Phong) ON DELETE CASCADE,
    FOREIGN KEY (ChapterId) REFERENCES ClassChapter (Id) ON DELETE CASCADE
) ENGINE = InnoDB;
