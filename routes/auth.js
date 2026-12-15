'use strict';

const { randomBytes, randomInt, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const { Router } = require('express');

const deriveKey = promisify(scrypt);
const roleCodes = { admin: '01', teacher: '02', student: '03' };
const roles = Object.fromEntries(Object.entries(roleCodes).map(([role, code]) => [code, role]));
const cookieName = 'learning_session';
const sessionLength = 12 * 60 * 60 * 1000;
const sessionPattern = /(?:^|;\s*)learning_session=([\w-]{43})(?=;|$)/;
const passwordPattern = /^scrypt\$([\w-]{22})\$([\w-]{86})$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const publicColumns = 'u.Ma_ND AS id, u.Ten AS firstName, u.Ho_Lot AS lastName, u.Email AS email';

function accountError(status, message) {
    return Object.assign(new Error(message), { status });
}

function text(value) {
    return typeof value === 'string' ? value.trim() : '';
}

function validateAccount({ firstName, lastName, email, password }) {
    firstName = text(firstName);
    lastName = text(lastName);
    email = text(email).toLowerCase();

    if (!firstName || [...firstName].length > 40 || !lastName || [...lastName].length > 20) {
        throw accountError(400, 'Nhập tên (tối đa 40 ký tự) và họ (tối đa 20 ký tự).');
    }
    if (email.length > 254 || !emailPattern.test(email)) {
        throw accountError(400, 'Địa chỉ email không hợp lệ.');
    }
    if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
        throw accountError(400, 'Mật khẩu phải có từ 8 đến 128 ký tự.');
    }

    return { firstName, lastName, email, password };
}

async function hashPassword(password) {
    const salt = randomBytes(16);
    const key = await deriveKey(password, salt, 64);
    return `scrypt$${salt.toString('base64url')}$${key.toString('base64url')}`;
}

async function verifyPassword(password, encoded) {
    const match = typeof encoded === 'string' && encoded.match(passwordPattern);
    const salt = match ? Buffer.from(match[1], 'base64url') : Buffer.alloc(16);
    const expected = match ? Buffer.from(match[2], 'base64url') : Buffer.alloc(64);
    const key = await deriveKey(password, salt, 64);
    return timingSafeEqual(key, expected) && Boolean(match);
}

function toPublicUser({ id, firstName, lastName, email, roleCode }) {
    return { id, firstName, lastName: lastName ?? '', email, role: roles[roleCode] };
}

async function insertUser(database, account, { role, active }) {
    const { firstName, lastName, email, password } = account;
    const passwordHash = await hashPassword(password);
    const roleCode = roleCodes[role];

    for (let attempt = 0; attempt < 5; attempt += 1) {
        const id = randomInt(36 ** 7).toString(36).padStart(7, '0').toUpperCase();
        try {
            await database.execute(`
                INSERT INTO NguoiDung (Ma_ND, Ma_Loai, Ho_Lot, Ten, Email, Mat_Khau, Trang_Thai, Ngay_Tao)
                VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(6))
            `, [id, roleCode, lastName, firstName, email, passwordHash, Number(active)]);
            return toPublicUser({ id, firstName, lastName, email, roleCode });
        } catch (error) {
            if (error.code !== 'ER_DUP_ENTRY') throw error;
            if (!/for key ['`](?:[^'`]+\.)?PRIMARY['`]$/i.test(error.sqlMessage ?? '')) {
                throw accountError(409, 'Email đã được đăng ký.');
            }
        }
    }

    throw accountError(503, 'Chưa tạo được mã tài khoản. Vui lòng thử lại.');
}

function createAuth(pool) {
    const router = Router();
    const sessions = new Map();
    let nextSessionCleanup = 0;

    function getSessionToken(req) {
        return req.headers.cookie?.match(sessionPattern)?.[1];
    }

    function cookieOptions(req) {
        return { httpOnly: true, sameSite: 'lax', secure: req.secure || process.env.APP_ORIGIN?.startsWith('https:') === true, path: '/' };
    }

    function startSession(req, res, user) {
        sessions.delete(getSessionToken(req));
        const now = Date.now();
        if (now >= nextSessionCleanup) {
            for (const [token, session] of sessions) {
                if (session.expiresAt <= now) sessions.delete(token);
            }
            nextSessionCleanup = now + 60_000;
        }
        const token = randomBytes(32).toString('base64url');
        sessions.set(token, { userId: user.id, expiresAt: now + sessionLength });
        res.cookie(cookieName, token, { ...cookieOptions(req), maxAge: sessionLength });
    }

    function clearUserSessions(userId, exceptToken) {
        for (const [token, session] of sessions) {
            if (session.userId === userId && token !== exceptToken) sessions.delete(token);
        }
    }

    async function sessionUser(req) {
        const token = getSessionToken(req);
        const session = sessions.get(token);
        if (!session) return null;
        if (session.expiresAt <= Date.now()) {
            sessions.delete(token);
            return null;
        }

        const [[user]] = await pool.execute(`
            SELECT ${publicColumns}, u.Ma_Loai AS roleCode, u.Trang_Thai AS active
            FROM NguoiDung u
            WHERE u.Ma_ND = ?
        `, [session.userId]);
        if (user?.active && roles[user.roleCode]) return toPublicUser(user);
        sessions.delete(token);
        return null;
    }

    async function optionalUser(req, res, next) {
        req.user = await sessionUser(req);
        next();
    }

    async function requireUser(req, res, next) {
        req.user = await sessionUser(req);
        if (!req.user) return res.status(401).json({ error: 'Vui lòng đăng nhập.' });
        next();
    }

    function requireAdmin(req, res, next) {
        if (req.user.role !== 'admin') {
            return res.status(403).json({ error: 'Bạn không có quyền quản trị.' });
        }
        next();
    }

    router.post('/register', async (req, res) => {
        const body = req.body ?? {};
        const { role } = body;
        if (role !== 'student' && role !== 'teacher') {
            throw accountError(400, 'Chọn vai trò học sinh hoặc giáo viên.');
        }
        const account = validateAccount(body);

        if (role === 'student') {
            const user = await insertUser(pool, account, { role, active: true });
            startSession(req, res, user);
            return res.status(201).json({ pending: false, user });
        }

        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();
            const user = await insertUser(connection, account, { role, active: false });
            await connection.execute(`
                INSERT INTO PheDuyet (Ma_ND, Ngay_Dang_Ky, Trang_Thai)
                VALUES (?, UTC_TIMESTAMP(6), 0)
            `, [user.id]);
            await connection.commit();
        } catch (error) {
            await connection.rollback();
            throw error;
        } finally {
            connection.release();
        }
        res.status(201).json({ pending: true });
    });

    router.post('/login', async (req, res) => {
        const { email: inputEmail, password } = req.body ?? {};
        const email = text(inputEmail).toLowerCase();
        if (email.length > 254 || !emailPattern.test(email) || typeof password !== 'string' || !password || password.length > 128) {
            throw accountError(400, 'Nhập email và mật khẩu hợp lệ.');
        }
        const [[account]] = await pool.execute(`
            SELECT ${publicColumns}, u.Ma_Loai AS roleCode, u.Mat_Khau AS passwordHash,
                   u.Trang_Thai AS active, p.Trang_Thai AS approvalStatus, p.Ghi_Chu AS rejectionReason
            FROM NguoiDung u
            LEFT JOIN PheDuyet p ON p.Ma_ND = u.Ma_ND
            WHERE u.Email = ?
        `, [email]);
        if (!await verifyPassword(password, account?.passwordHash) || !roles[account?.roleCode]) {
            throw accountError(401, 'Email hoặc mật khẩu không đúng.');
        }
        if (!account.active) {
            if (account.roleCode === roleCodes.teacher && account.approvalStatus === 0 && account.rejectionReason) {
                throw accountError(403, `Đơn đăng ký giáo viên bị từ chối. ${account.rejectionReason}`);
            }
            const pending = account.roleCode === roleCodes.teacher && account.approvalStatus === 0;
            throw accountError(403, pending ? 'Tài khoản đang chờ quản trị viên duyệt.' : 'Tài khoản chưa hoạt động.');
        }
        const user = toPublicUser(account);
        startSession(req, res, user);
        res.json({ user });
    });

    router.post('/logout', (req, res) => {
        sessions.delete(getSessionToken(req));
        res.clearCookie(cookieName, cookieOptions(req));
        res.json({ user: null });
    });

    router.get('/me', optionalUser, (req, res) => {
        res.set('Cache-Control', 'no-store').json({ user: req.user });
    });

    router.get('/admin/teachers', requireUser, requireAdmin, async (req, res) => {
        const [teachers] = await pool.execute(`
            SELECT ${publicColumns}
            FROM PheDuyet p
            JOIN NguoiDung u ON u.Ma_ND = p.Ma_ND
            WHERE u.Ma_Loai = ? AND u.Trang_Thai = 0 AND p.Trang_Thai = 0 AND p.Ghi_Chu IS NULL
            ORDER BY p.Ngay_Dang_Ky, u.Ma_ND
        `, [roleCodes.teacher]);
        res.json({ teachers });
    });

    router.post('/admin/teachers/:id/approve', requireUser, requireAdmin, async (req, res) => {
        const [result] = await pool.execute(`
            UPDATE NguoiDung u
            JOIN PheDuyet p ON p.Ma_ND = u.Ma_ND
            SET u.Trang_Thai = 1, p.Trang_Thai = 1
            WHERE u.Ma_ND = ? AND u.Ma_Loai = ? AND u.Trang_Thai = 0 AND p.Trang_Thai = 0 AND p.Ghi_Chu IS NULL
        `, [req.params.id, roleCodes.teacher]);
        if (!result.affectedRows) throw accountError(404, 'Không tìm thấy giáo viên đang chờ duyệt.');
        res.json({ approved: true });
    });

    return { router, requireUser, optionalUser, startSession, clearUserSessions };
}

module.exports = { createAuth, insertUser, validateAccount, hashPassword, verifyPassword };
