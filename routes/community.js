'use strict';

const { randomBytes, randomInt } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { Router } = require('express');
const { hashPassword, verifyPassword, validateNewPassword } = require('./auth');

const roles = { '01': 'admin', '02': 'teacher', '03': 'student' };
const userGroupFilters = new Map([
    ['staff', "AND u.Ma_Loai IN ('01', '02')"],
    ['students', "AND u.Ma_Loai = '03'"]
]);
const people = 'u.Ma_ND AS id, u.Ten AS firstName, u.Ho_Lot AS lastName, u.Ma_Loai AS roleCode';
const imageName = /^[a-f0-9]{32}\.(?:png|jpg|webp)$/;
const mediaDirectory = path.join(__dirname, '..', 'public', 'media');
const imageColumns = { avatar: 'Img_Avt', cover: 'Img_BG' };

function problem(status, message) {
    return Object.assign(new Error(message), { status });
}

function text(value, label, max, required = false) {
    if (typeof value !== 'string' && value != null) throw problem(400, `${label} không hợp lệ.`);
    const clean = value?.trim() ?? '';
    if ((required && !clean) || [...clean].length > max) {
        throw problem(400, `${label} ${required ? 'là bắt buộc và ' : ''}có tối đa ${max} ký tự.`);
    }
    return clean;
}

function toPerson({ roleCode, ...person }) {
    return { ...person, role: roles[roleCode] ?? null };
}

function validUserId(value) {
    if (!/^[A-Za-z0-9_-]{1,7}$/.test(value)) throw problem(404, 'Không tìm thấy tài khoản.');
    return value;
}

function imageUrl(file) {
    return imageName.test(file ?? '') ? '/media/' + file : null;
}

async function transaction(pool, operation) {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const result = await operation(connection);
        await connection.commit();
        return result;
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

async function withGeneratedId(createId, insert) {
    for (let attempt = 0; attempt < 5; attempt += 1) {
        const id = createId();
        try {
            await insert(id);
            return id;
        } catch (error) {
            if (error.code !== 'ER_DUP_ENTRY') throw error;
        }
    }
    throw problem(503, 'Vui lòng thử lại.');
}

function notify(database, userId, type, title, message, link = null) {
    return withGeneratedId(() => randomInt(36 ** 5).toString(36).padStart(5, '0').toUpperCase(), id =>
        database.execute(`
            INSERT INTO ThongBao (Ma_TB, Ma_ND, Loai_TB, Tieu_De, Noi_Dung, Thoi_Gian, Trang_Thai, Lien_Ket)
            VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(6), 0, ?)
        `, [id, userId, type, title, message, link]));
}

function profileData(body) {
    const firstName = text(body.firstName, 'Tên', 40, true);
    const lastName = text(body.lastName, 'Họ và tên đệm', 20, true);
    const alias = text(body.alias, 'Bí danh', 20) || null;
    const dob = text(body.dob, 'Ngày sinh', 10) || null;
    const phone = text(body.phone, 'Số điện thoại', 11) || null;
    const bio = text(body.bio, 'Giới thiệu', 300) || null;
    const gender = body.gender === '' || body.gender == null ? null : Number(body.gender);

    if (alias && !/^[\p{L}\p{M}\d_-]+$/u.test(alias)) {
        throw problem(400, 'Bí danh chỉ gồm chữ, số, dấu gạch ngang hoặc gạch dưới.');
    }
    if (phone && !/^\+?\d{7,11}$/.test(phone)) throw problem(400, 'Số điện thoại không hợp lệ.');
    if (gender !== null && ![1, 2, 3, '1', '2', '3'].includes(body.gender)) {
        throw problem(400, 'Giới tính không hợp lệ.');
    }
    if (dob) {
        const day = new Date(`${dob}T00:00:00.000Z`);
        if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(dob) || Number.isNaN(day.valueOf()) || day > new Date()
            || day.toISOString().slice(0, 10) !== dob) throw problem(400, 'Ngày sinh không hợp lệ.');
    }
    return [firstName, lastName, alias, dob, gender, phone, bio];
}

function parseImage(data) {
    if (typeof data !== 'string' || data.length > 120 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
        throw problem(400, 'Chọn ảnh PNG, JPEG hoặc WebP tối đa 90 KB.');
    }
    const image = Buffer.from(data, 'base64');
    if (image.length >= 24 && image.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
        return { image, extension: 'png' };
    if (image.length >= 12 && image.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) && image.readUInt16BE(image.length - 2) === 0xffd9)
        return { image, extension: 'jpg' };
    if (image.length >= 20 && image.toString('ascii', 0, 4) === 'RIFF' && image.toString('ascii', 8, 12) === 'WEBP')
        return { image, extension: 'webp' };
    throw problem(400, 'Ảnh phải có định dạng PNG, JPEG hoặc WebP.');
}

function createCommunity(pool, auth) {
    const router = Router();
    const { requireUser } = auth;

    function requireAdmin(req, res, next) {
        if (req.user.role !== 'admin') throw problem(403, 'Bạn không có quyền quản trị.');
        next();
    }

    async function getProfile(req, res) {
        const lookup = text(req.params.id ?? req.user.id, 'Mã hồ sơ', 20, true);
        const [[row]] = await pool.execute(`
            SELECT ${people}, u.Email AS email, u.Bi_Danh AS alias, u.Mo_Ta AS bio,
                   DATE_FORMAT(u.Ngay_Sinh, '%Y-%m-%d') AS dob, u.Gioi_Tinh AS gender,
                   u.SDT AS phone, u.Img_Avt AS avatar, u.Img_BG AS cover,
                   (SELECT COUNT(*) FROM ThichTrang t WHERE t.Nguoi_Dung = u.Ma_ND) AS likes,
                   (SELECT COUNT(*) FROM XemTrang x WHERE x.Nguoi_Dung = u.Ma_ND) AS views,
                   EXISTS (SELECT 1 FROM ThichTrang t WHERE t.Nguoi_Dung = u.Ma_ND
                           AND t.Nguoi_Thich = ? AND t.Thoi_Gian >= UTC_TIMESTAMP(6) - INTERVAL 1 DAY) AS liked
            FROM NguoiDung u
            WHERE u.Trang_Thai = 1 AND (u.Ma_ND = ? OR u.Bi_Danh = ?)
            ORDER BY (u.Ma_ND = ?) DESC LIMIT 1
        `, [req.user.id, lookup, lookup, lookup]);
        if (!row) throw problem(404, 'Không tìm thấy hồ sơ.');
        const { email, dob, gender, phone, avatar, cover, ...publicProfile } = toPerson(row);
        const profile = { ...publicProfile, avatar: imageUrl(avatar), cover: imageUrl(cover) };
        const isOwn = row.id === req.user.id;
        res.json({ profile: isOwn ? { ...profile, email, dob, gender, phone } : profile, isOwn });
    }

    router.get('/profile', requireUser, getProfile);
    router.get('/profile/:id', requireUser, getProfile);

    router.put('/profile', requireUser, async (req, res) => {
        const fields = profileData(req.body ?? {});
        try {
            await pool.execute(`
                UPDATE NguoiDung SET Ten = ?, Ho_Lot = ?, Bi_Danh = ?, Ngay_Sinh = ?,
                                     Gioi_Tinh = ?, SDT = ?, Mo_Ta = ? WHERE Ma_ND = ?
            `, [...fields, req.user.id]);
        } catch (error) {
            if (error.code === 'ER_DUP_ENTRY') throw problem(409, 'Bí danh đã được sử dụng.');
            throw error;
        }
        res.json({ updated: true });
    });

    router.put('/profile/password', requireUser, async (req, res) => {
        const { currentPassword, password } = req.body ?? {};
        if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 128) {
            throw problem(400, 'Nhập mật khẩu hiện tại hợp lệ.');
        }
        validateNewPassword(password);
        const [[row]] = await pool.execute('SELECT Mat_Khau AS password FROM NguoiDung WHERE Ma_ND = ?', [req.user.id]);
        if (!await verifyPassword(currentPassword, row?.password)) throw problem(403, 'Mật khẩu hiện tại không đúng.');
        const [result] = await pool.execute(`
            UPDATE NguoiDung SET Mat_Khau = ? WHERE Ma_ND = ? AND BINARY Mat_Khau = ?
        `, [await hashPassword(password), req.user.id, row.password]);
        if (!result.affectedRows) throw problem(409, 'Mật khẩu vừa thay đổi. Vui lòng thử lại.');
        auth.clearUserSessions(req.user.id);
        auth.startSession(req, res, req.user);
        res.json({ updated: true });
    });

    router.put('/profile/images/:kind', requireUser, async (req, res) => {
        const column = Object.hasOwn(imageColumns, req.params.kind) && imageColumns[req.params.kind];
        if (!column) throw problem(404, 'Không tìm thấy loại ảnh.');
        const { image, extension } = parseImage(req.body?.data);
        const file = `${randomBytes(16).toString('hex')}.${extension}`;
        await fs.mkdir(mediaDirectory, { recursive: true });
        const destination = path.join(mediaDirectory, file);
        await fs.writeFile(destination, image, { flag: 'wx' });
        let old;
        try {
            old = await transaction(pool, async connection => {
                const [[row]] = await connection.execute(`SELECT ${column} AS file FROM NguoiDung WHERE Ma_ND = ? FOR UPDATE`, [req.user.id]);
                if (!row) throw problem(404, 'Không tìm thấy hồ sơ.');
                await connection.execute(`UPDATE NguoiDung SET ${column} = ? WHERE Ma_ND = ?`, [file, req.user.id]);
                return row.file;
            });
        } catch (error) {
            await fs.unlink(destination).catch(() => {});
            throw error;
        }
        if (imageUrl(old)) await fs.unlink(path.join(mediaDirectory, old)).catch(() => {});
        res.json({ url: imageUrl(file) });
    });

    router.post('/profile/:id/interactions/:action', requireUser, async (req, res) => {
        const id = validUserId(req.params.id);
        const like = req.params.action === 'like';
        if (!like && req.params.action !== 'view') throw problem(404, 'Không tìm thấy thao tác.');
        const table = like ? 'ThichTrang' : 'XemTrang';
        const key = like ? 'Ma_YT' : 'Ma_XT';
        const actor = like ? 'Nguoi_Thich' : 'Nguoi_Xem';
        const count = await transaction(pool, async connection => {
            const [[target]] = await connection.execute(`
                SELECT Ma_ND AS id FROM NguoiDung WHERE Ma_ND = ? AND Trang_Thai = 1 FOR UPDATE
            `, [id]);
            if (!target || target.id === req.user.id) throw problem(404, 'Không tìm thấy hồ sơ khác.');
            const [[existing]] = await connection.execute(`
                SELECT ${key} FROM ${table} WHERE Nguoi_Dung = ? AND ${actor} = ?
                    AND Thoi_Gian >= UTC_TIMESTAMP(6) - INTERVAL 1 DAY LIMIT 1
            `, [target.id, req.user.id]);
            if (!existing) await connection.execute(`
                INSERT INTO ${table} (${key}, Nguoi_Dung, ${actor}, Thoi_Gian) VALUES (?, ?, ?, UTC_TIMESTAMP(6))
            `, [randomBytes(11).toString('base64url'), target.id, req.user.id]);
            const [[row]] = await connection.execute(`SELECT COUNT(*) AS total FROM ${table} WHERE Nguoi_Dung = ?`, [target.id]);
            return Number(row.total);
        });
        res.json({ count });
    });

    router.get('/teacher-application', requireUser, async (req, res) => {
        const [[application]] = await pool.execute(`
            SELECT Trang_Thai AS approved, Ghi_Chu AS reason, Ngay_Dang_Ky AS appliedAt FROM PheDuyet WHERE Ma_ND = ?
        `, [req.user.id]);
        res.json({ application: application ? {
            status: application.approved ? 'approved' : application.reason ? 'rejected' : 'pending',
            reason: application.reason, appliedAt: application.appliedAt,
        } : null });
    });

    router.post('/teacher-application', requireUser, async (req, res) => {
        if (req.user.role !== 'student') throw problem(403, 'Yêu cầu này dành cho học sinh.');
        try {
            await pool.execute(`INSERT INTO PheDuyet (Ma_ND, Ngay_Dang_Ky, Trang_Thai)
                SELECT Ma_ND, UTC_TIMESTAMP(6), 0 FROM NguoiDung WHERE Ma_ND = ? AND Ma_Loai = '03' AND Trang_Thai = 1`, [req.user.id]);
        } catch (error) {
            if (error.code === 'ER_DUP_ENTRY') throw problem(409, 'Bạn đã có yêu cầu.');
            throw error;
        }
        res.status(201).json({ applied: true });
    });

    router.delete('/teacher-application', requireUser, async (req, res) => {
        if (req.user.role !== 'student') throw problem(403, 'Yêu cầu này dành cho học sinh.');
        await pool.execute(`DELETE p FROM PheDuyet p JOIN NguoiDung u ON u.Ma_ND = p.Ma_ND
            WHERE p.Ma_ND = ? AND p.Trang_Thai = 0 AND u.Ma_Loai = '03'`, [req.user.id]);
        res.json({ cancelled: true });
    });

    router.get('/people', requireUser, async (req, res) => {
        const query = text(req.query.q, 'Tên cần tìm', 60);
        if (!query) return res.json({ people: [] });
        const [rows] = await pool.execute(`
            SELECT ${people}, u.Bi_Danh AS alias FROM NguoiDung u
            WHERE u.Ma_ND <> ? AND u.Trang_Thai = 1
                AND LOCATE(?, CONCAT_WS(' ', u.Ho_Lot, u.Ten, u.Bi_Danh, u.Ma_ND)) > 0
            ORDER BY u.Ten, u.Ho_Lot LIMIT 30`, [req.user.id, query]);
        res.json({ people: rows.map(toPerson) });
    });

    router.get('/messages', requireUser, async (req, res) => {
        const id = req.user.id;
        const [rows] = await pool.execute(`
            WITH contacts AS (
                SELECT *, IF(Nguoi_Gui = ?, Nguoi_Nhan, Nguoi_Gui) AS peer
                FROM TinNhan WHERE Nguoi_Gui = ? OR Nguoi_Nhan = ?
            ), ordered AS (
                SELECT *, ROW_NUMBER() OVER (PARTITION BY peer ORDER BY Thoi_Gian DESC, ID DESC) AS rankNo,
                       SUM(Nguoi_Nhan = ? AND Trang_Thai = 0) OVER (PARTITION BY peer) AS unread
                FROM contacts
            )
            SELECT ${people}, m.Noi_Dung AS preview, m.Thoi_Gian AS sentAt, m.unread
            FROM ordered m JOIN NguoiDung u ON u.Ma_ND = m.peer
            WHERE m.rankNo = 1 ORDER BY m.Thoi_Gian DESC, m.ID DESC LIMIT 100
        `, [id, id, id, id]);
        res.json({ conversations: rows.map(toPerson) });
    });

    router.get('/messages/:id', requireUser, async (req, res) => {
        const self = req.user.id;
        const target = validUserId(req.params.id);
        const [[person]] = await pool.execute(`
            SELECT ${people}, u.Trang_Thai AS active FROM NguoiDung u
            WHERE u.Ma_ND = ? AND (u.Trang_Thai = 1 OR EXISTS (
                SELECT 1 FROM TinNhan m WHERE (m.Nguoi_Gui = ? AND m.Nguoi_Nhan = u.Ma_ND)
                    OR (m.Nguoi_Gui = u.Ma_ND AND m.Nguoi_Nhan = ?)
            ))
        `, [target, self, self]);
        if (!person || person.id === self) throw problem(404, 'Không tìm thấy cuộc trò chuyện.');
        const peer = toPerson(person);
        const rawBefore = req.query.before;
        const before = rawBefore === undefined ? null : Number(rawBefore);
        if (before !== null && (!/^-?\d+$/.test(rawBefore) || !Number.isInteger(before) || before < -2147483648 || before > 2147483647)) {
            throw problem(400, 'Mốc tin nhắn không hợp lệ.');
        }
        const [messages] = await pool.execute(`
            SELECT m.ID AS id, m.Nguoi_Gui AS senderId, m.Noi_Dung AS content,
                   DATE_FORMAT(m.Thoi_Gian, '%Y-%m-%dT%H:%i:%s.%fZ') AS sentAt, m.Trang_Thai AS isRead
            FROM TinNhan m
            LEFT JOIN TinNhan anchor ON anchor.ID = ? AND ((anchor.Nguoi_Gui = ? AND anchor.Nguoi_Nhan = ?)
                OR (anchor.Nguoi_Gui = ? AND anchor.Nguoi_Nhan = ?))
            WHERE ((m.Nguoi_Gui = ? AND m.Nguoi_Nhan = ?) OR (m.Nguoi_Gui = ? AND m.Nguoi_Nhan = ?))
                AND (? IS NULL OR (m.Thoi_Gian, m.ID) < (anchor.Thoi_Gian, anchor.ID))
            ORDER BY m.Thoi_Gian DESC, m.ID DESC LIMIT 51
        `, [before, self, peer.id, peer.id, self, self, peer.id, peer.id, self, before]);
        const page = messages.slice(0, 50);
        res.json({ peer, olderBefore: messages.length > 50 ? page.at(-1).id : null, messages: page.reverse() });
    });

    router.post('/messages/read-all', requireUser, async (req, res) => {
        await pool.execute('UPDATE TinNhan SET Trang_Thai = 1 WHERE Nguoi_Nhan = ? AND Trang_Thai = 0', [req.user.id]);
        res.json({ read: true });
    });

    router.post('/messages/:id', requireUser, async (req, res) => {
        const content = text(req.body?.content, 'Tin nhắn', 500, true);
        const recipient = validUserId(req.params.id);
        const id = await withGeneratedId(() => randomInt(1, 2147483648), async messageId => {
            const [result] = await pool.execute(`
                INSERT INTO TinNhan (ID, Nguoi_Gui, Nguoi_Nhan, Thoi_Gian, Noi_Dung, Trang_Thai)
                SELECT ?, sender.Ma_ND, recipient.Ma_ND, UTC_TIMESTAMP(6), ?, 0
                FROM NguoiDung sender JOIN NguoiDung recipient ON recipient.Ma_ND = ?
                WHERE sender.Ma_ND = ? AND sender.Ma_ND <> recipient.Ma_ND
                    AND sender.Trang_Thai = 1 AND recipient.Trang_Thai = 1
            `, [messageId, content, recipient, req.user.id]);
            if (!result.affectedRows) throw problem(404, 'Không tìm thấy người nhận đang hoạt động.');
        });
        res.status(201).json({ id });
    });

    router.post('/messages/:id/read', requireUser, async (req, res) => {
        const peer = validUserId(req.params.id);
        const ids = req.body?.ids;
        if (!Array.isArray(ids) || ids.length > 50 || ids.some(id => !Number.isInteger(id) || id < -2147483648 || id > 2147483647)) {
            throw problem(400, 'Danh sách tin nhắn không hợp lệ.');
        }
        if (ids.length) await pool.execute(`UPDATE TinNhan SET Trang_Thai = 1
            WHERE Nguoi_Nhan = ? AND Nguoi_Gui = ? AND ID IN (${ids.map(() => '?').join(',')})`, [req.user.id, peer, ...ids]);
        res.json({ read: true });
    });

    router.get('/notifications/summary', requireUser, async (req, res) => {
        const [[row]] = await pool.execute(`SELECT
            (SELECT COUNT(*) FROM TinNhan WHERE Nguoi_Nhan = ? AND Trang_Thai = 0) AS messages,
            (SELECT COUNT(*) FROM ThongBao WHERE Ma_ND = ? AND Trang_Thai = 0) AS notifications`, [req.user.id, req.user.id]);
        res.json({ messages: Number(row.messages), notifications: Number(row.notifications) });
    });

    router.get('/notifications', requireUser, async (req, res) => {
        const offset = Number(req.query.offset ?? 0);
        if (!Number.isSafeInteger(offset) || offset < 0) throw problem(400, 'Trang thông báo không hợp lệ.');
        const [rows] = await pool.execute(`SELECT Ma_TB AS id, Tieu_De AS title, Noi_Dung AS content, Thoi_Gian AS sentAt,
            Trang_Thai AS isRead, Lien_Ket AS link FROM ThongBao WHERE Ma_ND = ?
            ORDER BY Thoi_Gian DESC, Ma_TB DESC LIMIT 51 OFFSET ?`, [req.user.id, offset]);
        res.json({ notifications: rows.slice(0, 50), nextOffset: rows.length > 50 ? offset + 50 : null });
    });

    router.post('/notifications/read-all', requireUser, async (req, res) => {
        await pool.execute('UPDATE ThongBao SET Trang_Thai = 1 WHERE Ma_ND = ? AND Trang_Thai = 0', [req.user.id]);
        res.json({ read: true });
    });

    router.post('/notifications/:id/read', requireUser, async (req, res) => {
        await pool.execute('UPDATE ThongBao SET Trang_Thai = 1 WHERE Ma_ND = ? AND Ma_TB = ?', [req.user.id, req.params.id]);
        res.json({ read: true });
    });

    router.get('/admin/users', requireUser, requireAdmin, async (req, res) => {
        const query = text(req.query.q, 'Tên cần tìm', 100);
        const offset = Number(req.query.offset ?? 0);
        if (!Number.isSafeInteger(offset) || offset < 0) throw problem(400, 'Trang tài khoản không hợp lệ.');
        const group = req.query.group;
        const groupFilter = group === undefined ? '' : userGroupFilters.get(group);
        if (groupFilter === undefined) throw problem(400, 'Nhóm tài khoản không hợp lệ.');
        const [rows] = await pool.execute(`SELECT ${people}, u.Email AS email, u.Trang_Thai AS active,
            CASE WHEN p.Ma_ND IS NULL THEN NULL WHEN p.Trang_Thai = 1 THEN 'approved'
                 WHEN p.Ghi_Chu IS NOT NULL THEN 'rejected' ELSE 'pending' END AS applicationStatus,
            p.Ghi_Chu AS reason FROM NguoiDung u LEFT JOIN PheDuyet p ON p.Ma_ND = u.Ma_ND
            WHERE (? = '' OR LOCATE(?, CONCAT_WS(' ', u.Ho_Lot, u.Ten, u.Email, u.Ma_ND)) > 0)
            ${groupFilter}
            ORDER BY (applicationStatus = 'pending') DESC, u.Ngay_Tao DESC, u.Ma_ND LIMIT 51 OFFSET ?`, [query, query, offset]);
        res.json({ users: rows.slice(0, 50).map(toPerson), nextOffset: rows.length > 50 ? offset + 50 : null });
    });

    router.put('/admin/users/:id/status', requireUser, requireAdmin, async (req, res) => {
        const id = validUserId(req.params.id);
        const { active } = req.body ?? {};
        if (typeof active !== 'boolean') throw problem(400, 'Chọn trạng thái tài khoản hợp lệ.');
        const [[person]] = await pool.execute(`SELECT u.Ma_ND AS id, u.Ma_Loai AS roleCode, u.Trang_Thai AS active,
            (p.Ma_ND IS NOT NULL AND p.Trang_Thai = 0) AS needsApproval FROM NguoiDung u
            LEFT JOIN PheDuyet p ON p.Ma_ND = u.Ma_ND WHERE u.Ma_ND = ?`, [id]);
        if (!person) throw problem(404, 'Không tìm thấy tài khoản.');
        if (person.roleCode === '01') throw problem(403, 'Không thể khóa tài khoản quản trị viên.');
        if (active && person.roleCode === '02' && person.needsApproval) throw problem(409, 'Hãy xử lý đơn đăng ký giáo viên.');
        await pool.execute("UPDATE NguoiDung SET Trang_Thai = ? WHERE Ma_ND = ? AND Ma_Loai <> '01'", [Number(active), person.id]);
        if (!active) auth.clearUserSessions(person.id);
        res.json({ active });
    });

    router.put('/admin/users/:id/role', requireUser, requireAdmin, async (req, res) => {
        const id = validUserId(req.params.id);
        const { role, transferClasses = false } = req.body ?? {};
        if (!['student', 'teacher'].includes(role) || typeof transferClasses !== 'boolean') {
            throw problem(400, 'Chọn vai trò học sinh hoặc giáo viên hợp lệ.');
        }
        const roleCode = role === 'teacher' ? '02' : '03';

        const result = await transaction(pool, async connection => {
            const [[person]] = await connection.execute(
                'SELECT Ma_ND AS id, Ma_Loai AS roleCode FROM NguoiDung WHERE Ma_ND = ? FOR UPDATE', [id]);
            if (!person) throw problem(404, 'Không tìm thấy tài khoản.');
            if (!['02', '03'].includes(person.roleCode) || person.id === req.user.id) {
                throw problem(403, 'Chỉ đổi được vai trò của tài khoản học sinh hoặc giáo viên.');
            }
            if (person.roleCode === roleCode) return { changed: false, transferredClasses: 0 };

            let transferredClasses = 0;
            if (role === 'student') {
                if (transferClasses) {
                    const [moved] = await connection.execute('UPDATE LopHoc SET Ma_ND = ? WHERE Ma_ND = ?',
                        [req.user.id, person.id]);
                    transferredClasses = moved.affectedRows;
                } else {
                    const [[owned]] = await connection.execute('SELECT Ma_Lop FROM LopHoc WHERE Ma_ND = ? LIMIT 1 FOR UPDATE',
                        [person.id]);
                    if (owned) throw problem(409, 'Giáo viên đang phụ trách lớp. Hãy xác nhận chuyển các lớp cho quản trị viên trước khi đổi vai trò.');
                }
                await connection.execute('DELETE FROM PheDuyet WHERE Ma_ND = ?', [person.id]);
            } else {
                await connection.execute(`
                    INSERT INTO PheDuyet (Ma_ND, Ngay_Dang_Ky, Trang_Thai, Ghi_Chu)
                    VALUES (?, UTC_TIMESTAMP(6), 1, NULL)
                    ON DUPLICATE KEY UPDATE Trang_Thai = 1, Ghi_Chu = NULL
                `, [person.id]);
            }

            await connection.execute('UPDATE NguoiDung SET Ma_Loai = ? WHERE Ma_ND = ?', [roleCode, person.id]);
            return { changed: true, transferredClasses, id: person.id };
        });

        if (result.changed) auth.clearUserSessions(result.id);
        res.json({ role, transferredClasses: result.transferredClasses });
    });

    router.post('/admin/users/:id/teacher-application', requireUser, requireAdmin, async (req, res) => {
        const id = validUserId(req.params.id);
        const { approve, reason: inputReason } = req.body ?? {};
        if (typeof approve !== 'boolean') throw problem(400, 'Chọn kết quả phê duyệt hợp lệ.');
        const reason = approve ? null : text(inputReason, 'Lý do từ chối', 200, true);
        await transaction(pool, async connection => {
            const [[row]] = await connection.execute(`
                SELECT u.Ma_ND AS id, u.Ma_Loai AS roleCode, u.Trang_Thai AS active
                FROM NguoiDung u JOIN PheDuyet p ON p.Ma_ND = u.Ma_ND
                WHERE u.Ma_ND = ? AND u.Ma_Loai IN ('02', '03') AND p.Trang_Thai = 0 AND p.Ghi_Chu IS NULL FOR UPDATE
            `, [id]);
            if (!row) throw problem(404, 'Không tìm thấy đơn đăng ký chờ xét duyệt.');
            if (approve && row.roleCode === '03' && !row.active) throw problem(409, 'Mở khóa tài khoản trước khi duyệt.');
            if (approve) await connection.execute("UPDATE NguoiDung SET Ma_Loai = '02', Trang_Thai = 1 WHERE Ma_ND = ?", [row.id]);
            await connection.execute('UPDATE PheDuyet SET Trang_Thai = ?, Ghi_Chu = ? WHERE Ma_ND = ?', [Number(approve), reason, row.id]);
            await notify(connection, row.id, 'teacher', approve ? 'Đã duyệt giáo viên' : 'Đơn bị từ chối',
                approve ? 'Tài khoản của bạn đã được duyệt làm giáo viên.' : reason, '#profile');
        });
        res.json({ approved: approve });
    });

    return router;
}

module.exports = createCommunity;
module.exports.notify = notify;
