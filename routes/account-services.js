const { Router } = require('express');
const { randomBytes, createHash } = require('node:crypto');
const nodemailer = require('nodemailer');
const transact = require('../lib/transaction');
const { insertUser, hashPassword } = require('./auth');

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const tokenPattern = /^[a-zA-Z0-9_-]{43}$/;
const googleCookie = 'learning_google';
const googlePath = '/api/auth/google';
const roleMap = { '01': 'admin', '02': 'teacher', '03': 'student' };

function fail(status, message) {
    throw Object.assign(new Error(message), { status, expose: true });
}

function randomToken() {
    return randomBytes(32).toString('base64url');
}

function digest(token) {
    return createHash('sha256').update(token).digest();
}

function appOrigin() {
    const url = URL.parse(process.env.APP_ORIGIN || '');
    return ['http:', 'https:'].includes(url?.protocol) ? url.origin : null;
}

function createEmailSender(origin) {
    if (!origin) return null;
    const { RESEND_API_KEY: resendApiKey, RESEND_FROM: resendFrom, SMTP_FROM: smtpFrom } = process.env;
    if (resendApiKey && resendFrom) {
        return async (message) => {
            const response = await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: { Authorization: 'Bearer ' + resendApiKey, 'Content-Type': 'application/json' },
                body: JSON.stringify({ from: resendFrom, ...message }),
                redirect: 'error',
                signal: AbortSignal.timeout(10_000)
            });
            await response.body?.cancel();
            if (!response.ok) {
                throw Object.assign(new Error('Resend rejected the email.'), { code: `RESEND_HTTP_${response.status}` });
            }
        };
    }
    if (!process.env.SMTP_HOST || !smtpFrom) return null;
    const port = Number(process.env.SMTP_PORT || 587);
    const secure = port === 465 || process.env.SMTP_SECURE === 'true';
    const smtp = nodemailer.createTransport({
        host: process.env.SMTP_HOST, port, secure,
        requireTLS: !secure && process.env.SMTP_REQUIRE_TLS !== 'false',
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined,
        connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10000
    });
    return (message) => smtp.sendMail({ from: smtpFrom, ...message });
}

function createAccountServices(pool, auth) {
    const router = Router();
    const origin = appOrigin();
    const sendEmail = createEmailSender(origin);
    const clientId = process.env.GOOGLE_CLIENT_ID;
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
    const redirectUri = origin ? origin + googlePath + '/callback' : null;
    const googleAvailable = Boolean(redirectUri && clientId && clientSecret);
    const pendingGoogle = new Map();
    const resetLimits = new Map();

    router.get('/auth/options', (req, res) => {
        res.json({ google: googleAvailable, passwordReset: Boolean(sendEmail) });
    });

    router.post('/auth/password/forgot', async (req, res) => {
        if (!sendEmail) fail(503, 'Máy chủ chưa cấu hình email khôi phục.');
        const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
        if (!emailPattern.test(email) || email.length > 254) fail(400, 'Địa chỉ email không hợp lệ.');
        const now = Date.now();
        for (const [key, expires] of resetLimits) {
            if (expires <= now) resetLimits.delete(key);
        }
        const ip = 'ip:' + req.ip;
        const address = 'email:' + email;
        if (resetLimits.has(ip) || resetLimits.has(address) || resetLimits.size >= 5000) {
            fail(429, 'Vui lòng đợi trước khi yêu cầu lại.');
        }
        resetLimits.set(ip, now + 10_000);
        resetLimits.set(address, now + 60_000);
        const [[account]] = await pool.execute(
            'SELECT Ma_ND AS id FROM NguoiDung WHERE Email = ? AND Trang_Thai = 1', [email]
        );
        if (account) {
            const token = randomToken();
            await pool.execute(`
                INSERT INTO PasswordReset (Ma_ND, TokenHash, ExpiresAt)
                VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(6), INTERVAL 30 MINUTE)) AS incoming
                ON DUPLICATE KEY UPDATE TokenHash = incoming.TokenHash, ExpiresAt = incoming.ExpiresAt`,
            [account.id, digest(token)]);
            // Respond the same way for known and unknown addresses, regardless of email delivery time.
            sendEmail({
                to: email, subject: 'Đặt lại mật khẩu Dạy Học Trực Tuyến',
                text: `Mở ${origin}/#reset/${token} để đặt lại mật khẩu. Liên kết có hiệu lực 30 phút.`
            }).catch((error) => console.error('Không gửi được email khôi phục:', error.code ?? error.name));
        }
        res.status(202).json({ accepted: true });
    });

    router.post('/auth/password/reset', async (req, res) => {
        const { token, password } = req.body ?? {};
        if (typeof token !== 'string' || !tokenPattern.test(token) ||
            typeof password !== 'string' || password.length < 8 || password.length > 128) {
            fail(400, 'Liên kết hoặc mật khẩu mới không hợp lệ.');
        }
        const fingerprint = digest(token);
        const [[found]] = await pool.execute(`
            SELECT Ma_ND FROM PasswordReset WHERE TokenHash = ? AND ExpiresAt > UTC_TIMESTAMP(6)`, [fingerprint]);
        if (!found) fail(400, 'Liên kết đã hết hạn hoặc đã được dùng.');
        const passwordHash = await hashPassword(password);
        const userId = await transact(pool, async (connection) => {
            const [[record]] = await connection.execute(`
                SELECT Ma_ND AS id FROM PasswordReset
                WHERE TokenHash = ? AND ExpiresAt > UTC_TIMESTAMP(6) FOR UPDATE`, [fingerprint]);
            if (!record) fail(400, 'Liên kết đã hết hạn hoặc đã được dùng.');
            const [updated] = await connection.execute(`
                UPDATE NguoiDung SET Mat_Khau = ? WHERE Ma_ND = ? AND Trang_Thai = 1`, [passwordHash, record.id]);
            if (!updated.affectedRows) fail(400, 'Liên kết đã hết hạn hoặc đã được dùng.');
            await connection.execute('DELETE FROM PasswordReset WHERE Ma_ND = ?', [record.id]);
            return record.id;
        });
        auth.clearUserSessions(userId);
        res.json({ reset: true });
    });

    function cookieOptions() {
        return { path: googlePath, httpOnly: true, sameSite: 'lax', secure: origin?.startsWith('https:') ?? false };
    }

    function startGoogle(res, userId) {
        if (!googleAvailable) fail(503, 'Máy chủ chưa cấu hình đăng nhập Google.');
        const now = Date.now();
        for (const [state, record] of pendingGoogle) {
            if (record.expires <= now) pendingGoogle.delete(state);
        }
        if (pendingGoogle.size >= 5000) fail(429, 'Vui lòng thử lại sau.');
        const state = randomToken();
        const verifier = randomToken();
        pendingGoogle.set(state, { verifier, userId, expires: now + 10 * 60_000 });
        const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        url.search = new URLSearchParams({
            client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid email profile',
            state, code_challenge_method: 'S256', code_challenge: digest(verifier).toString('base64url'),
            prompt: 'select_account'
        }).toString();
        res.cookie(googleCookie, state, { ...cookieOptions(), maxAge: 10 * 60_000 });
        return url.href;
    }

    router.get('/auth/google', (req, res) => res.redirect(303, startGoogle(res, null)));
    router.post('/auth/google/link', auth.requireUser, (req, res) => {
        res.json({ url: startGoogle(res, req.user.id) });
    });

    router.get('/auth/google/callback', auth.optionalUser, async (req, res) => {
        res.set('Referrer-Policy', 'no-referrer');
        const { state, code } = req.query;
        const cookie = req.headers.cookie?.match(/(?:^|;\s*)learning_google=([a-zA-Z0-9_-]{43})(?=;|$)/)?.[1];
        const request = typeof state === 'string' && state === cookie ? pendingGoogle.get(state) : null;
        res.clearCookie(googleCookie, cookieOptions());
        if (!request || request.expires <= Date.now() || !googleAvailable) return res.redirect('/#google/invalid');
        pendingGoogle.delete(state);
        if (typeof code !== 'string' || (request.userId && request.userId !== req.user?.id)) {
            return res.redirect('/#google/invalid');
        }
        try {
            const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
                method: 'POST', signal: AbortSignal.timeout(10_000),
                body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret,
                    redirect_uri: redirectUri, grant_type: 'authorization_code', code_verifier: request.verifier })
            });
            const token = await tokenResponse.json();
            if (!tokenResponse.ok || typeof token.access_token !== 'string') return res.redirect('/#google/invalid');
            const profileResponse = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
                headers: { Authorization: 'Bearer ' + token.access_token }, signal: AbortSignal.timeout(10_000)
            });
            const profile = await profileResponse.json();
            const email = typeof profile.email === 'string' ? profile.email.toLowerCase() : '';
            if (!profileResponse.ok || profile.email_verified !== true || !/^[\x21-\x7e]{1,255}$/.test(profile.sub || '') ||
                email.length > 254 || !emailPattern.test(email)) return res.redirect('/#google/invalid');
            if (request.userId) {
                if (email !== req.user.email.toLowerCase()) return res.redirect('/#google/mismatch');
                try {
                    await pool.execute('INSERT INTO GoogleIdentity (Subject, Ma_ND) VALUES (?, ?)', [profile.sub, request.userId]);
                } catch (error) {
                    if (error.code === 'ER_DUP_ENTRY') return res.redirect('/#google/linked-before');
                    throw error;
                }
                return res.redirect('/#google/linked');
            }
            const result = await transact(pool, async (connection) => {
                const [[existing]] = await connection.execute(`
                    SELECT u.Ma_ND AS id, u.Ten AS firstName, u.Ho_Lot AS lastName, u.Email AS email,
                           u.Trang_Thai AS active, u.Ma_Loai AS role
                    FROM GoogleIdentity g JOIN NguoiDung u ON u.Ma_ND = g.Ma_ND WHERE g.Subject = ?`, [profile.sub]);
                if (existing) {
                    if (!existing.active || !roleMap[existing.role]) return { error: 'locked' };
                    const { id, firstName, lastName, email: storedEmail, role } = existing;
                    return { user: { id, firstName, lastName, email: storedEmail, role: roleMap[role] } };
                }
                const [[sameEmail]] = await connection.execute('SELECT Ma_ND FROM NguoiDung WHERE Email = ?', [email]);
                if (sameEmail) return { error: 'existing' };
                const firstName = Array.from(profile.given_name || profile.name || 'Học viên').slice(0, 40).join('');
                const lastName = Array.from(profile.family_name || 'Google').slice(0, 20).join('');
                const user = await insertUser(connection, { firstName, lastName, email, password: randomToken() },
                    { role: 'student', active: true });
                await connection.execute('INSERT INTO GoogleIdentity (Subject, Ma_ND) VALUES (?, ?)', [profile.sub, user.id]);
                return { user };
            });
            if (result.error) return res.redirect('/#google/' + result.error);
            auth.startSession(req, res, result.user);
            res.redirect('/#kham-pha');
        } catch (error) {
            console.error('Đăng nhập Google:', error.code ?? error.name);
            res.redirect('/#google/unavailable');
        }
    });

    return router;
}

module.exports = createAccountServices;
