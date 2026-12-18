const { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } = require('node:crypto');
const { Router } = require('express');
const transact = require('../lib/transaction');
const { insertUser, validateAccount, validateEmail } = require('./auth');

const challengePattern = /^[a-zA-Z0-9_-]{43}$/;
const otpPattern = /^[0-9]{6}$/;
const otpMinutes = 10;
const maxAttempts = 5;
const maxSends = 3;

function fail(status, message) {
    throw Object.assign(new Error(message), { status, expose: true });
}

function hashChallenge(email, challenge) {
    return createHash('sha256').update(challenge).update(email).digest();
}

function hashCode(challenge, code) {
    return createHmac('sha256', challenge).update(code).digest();
}

async function reserveCode(pool, email, challengeHash, codeHash) {
    return transact(pool, async (connection) => {
        await connection.execute(`
            INSERT INTO RegistrationVerification (Email, ChallengeHash, CodeHash, SentAt, ExpiresAt)
            VALUES (?, ?, ?, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6) + INTERVAL ${otpMinutes} MINUTE)
            ON DUPLICATE KEY UPDATE Email = RegistrationVerification.Email
        `, [email, challengeHash, codeHash]);
        const [[account]] = await connection.execute('SELECT Ma_ND FROM NguoiDung WHERE Email = ?', [email]);
        if (account) fail(409, 'Email đã được đăng ký.');

        const [[current]] = await connection.execute(`
            SELECT ChallengeHash, CodeHash, FailedAttempts, SendCount, ExpiresAt <= UTC_TIMESTAMP(6) AS expired,
                   DATE_FORMAT(ExpiresAt, '%Y-%m-%d %H:%i:%s.%f') AS previousExpiry,
                   SentAt > UTC_TIMESTAMP(6) - INTERVAL 1 MINUTE AS tooSoon
            FROM RegistrationVerification WHERE Email = ? FOR UPDATE
        `, [email]);
        if (timingSafeEqual(current.ChallengeHash, challengeHash)) return null;
        if (current.tooSoon) fail(429, 'Vui lòng đợi 1 phút trước khi gửi lại mã.');
        if (!current.expired && (current.SendCount >= maxSends || current.FailedAttempts >= maxAttempts)) {
            fail(429, 'Đã quá số lần gửi hoặc nhập mã. Hãy đợi mã hết hạn rồi gửi mã mới.');
        }
        await connection.execute(`
            UPDATE RegistrationVerification
            SET ChallengeHash = ?, CodeHash = ?, SentAt = UTC_TIMESTAMP(6),
                FailedAttempts = IF(ExpiresAt <= UTC_TIMESTAMP(6), 0, FailedAttempts),
                SendCount = IF(ExpiresAt <= UTC_TIMESTAMP(6), 1, SendCount + 1),
                ExpiresAt = UTC_TIMESTAMP(6) + INTERVAL ${otpMinutes} MINUTE
            WHERE Email = ?
        `, [challengeHash, codeHash, email]);
        return current.expired ? null : current;
    });
}

async function cancelUndeliveredCode(pool, email, challengeHash, previous) {
    // Keep SentAt for the resend cooldown. Only undo this specific reservation.
    if (previous) {
        await pool.execute(`
            UPDATE RegistrationVerification SET ChallengeHash = ?, CodeHash = ?, SendCount = ?, ExpiresAt = ?
            WHERE Email = ? AND ChallengeHash = ?
        `, [previous.ChallengeHash, previous.CodeHash, previous.SendCount, previous.previousExpiry, email, challengeHash]);
    } else {
        await pool.execute(`
            UPDATE RegistrationVerification SET SendCount = 0, ExpiresAt = SentAt
            WHERE Email = ? AND ChallengeHash = ?
        `, [email, challengeHash]);
    }
}

module.exports = function createRegistration(pool, auth, sendEmail) {
    const router = Router();
    const sendLimits = new Map();
    let nextCleanupAt = 0;

    async function limitSends(ip) {
        const now = Date.now();
        if (now >= nextCleanupAt) {
            nextCleanupAt = now + 60_000;
            for (const [key, entry] of sendLimits) {
                if (entry.expiresAt <= now) sendLimits.delete(key);
            }
            await pool.query(`
                DELETE FROM RegistrationVerification WHERE ExpiresAt < UTC_TIMESTAMP(6) - INTERVAL 1 HOUR
                ORDER BY ExpiresAt LIMIT 1000
            `);
        }
        let entry = sendLimits.get(ip);
        if (!entry || entry.expiresAt <= now) {
            if (!entry && sendLimits.size >= 5000) fail(429, 'Vui lòng thử lại sau.');
            entry = { requests: 0, expiresAt: now + 10 * 60_000 };
            sendLimits.set(ip, entry);
        }
        if (entry.requests >= 60) fail(429, 'Vui lòng thử lại sau.');
        entry.requests += 1;
    }

    router.post('/register/code', async (req, res) => {
        if (!sendEmail) fail(503, 'Máy chủ chưa cấu hình email xác nhận.');
        const email = validateEmail(req.body?.email);
        await limitSends(req.ip);
        const challenge = randomBytes(32).toString('base64url');
        const code = String(randomInt(1_000_000)).padStart(6, '0');
        const challengeHash = hashChallenge(email, challenge);
        const previous = await reserveCode(pool, email, challengeHash, hashCode(challenge, code));
        try {
            await sendEmail({
                to: email,
                subject: 'Mã xác nhận đăng ký Dạy Học Trực Tuyến',
                text: `Mã xác nhận đăng ký của bạn là ${code}. Mã có hiệu lực trong ${otpMinutes} phút.`
            });
        } catch (error) {
            console.error('Không gửi được mã xác nhận đăng ký:', error.code ?? error.name);
            await cancelUndeliveredCode(pool, email, challengeHash, previous);
            if (error.code === 'RESEND_TEST_RECIPIENT') {
                fail(503, 'Dịch vụ email đang ở chế độ thử nghiệm. Hãy liên hệ quản trị viên để bật gửi mã đến địa chỉ này.');
            }
            fail(502, 'Chưa gửi được email xác nhận. Vui lòng thử gửi lại sau 1 phút.');
        }
        res.status(202).json({ email, challenge });
    });

    router.post('/register', async (req, res) => {
        const body = req.body ?? {};
        const { role, challenge, code } = body;
        if (role !== 'student' && role !== 'teacher') fail(400, 'Chọn vai trò học sinh hoặc giáo viên.');
        const account = validateAccount(body);
        if (typeof challenge !== 'string' || !challengePattern.test(challenge) ||
            typeof code !== 'string' || !otpPattern.test(code)) {
            fail(400, 'Nhập mã xác nhận gồm 6 chữ số đã gửi đến email.');
        }
        const pending = role === 'teacher';
        const user = await transact(pool, async (connection) => {
            const [[verification]] = await connection.execute(`
                SELECT ChallengeHash, CodeHash, FailedAttempts, ExpiresAt > UTC_TIMESTAMP(6) AS valid
                FROM RegistrationVerification WHERE Email = ? FOR UPDATE
            `, [account.email]);
            if (!verification?.valid || !timingSafeEqual(verification.ChallengeHash, hashChallenge(account.email, challenge))) {
                fail(400, 'Yêu cầu xác nhận đã hết hiệu lực. Vui lòng gửi lại mã.');
            }
            if (verification.FailedAttempts >= maxAttempts) {
                fail(429, 'Bạn đã nhập sai quá nhiều lần. Hãy đợi mã hết hạn rồi gửi mã mới.');
            }
            if (!timingSafeEqual(verification.CodeHash, hashCode(challenge, code))) {
                await connection.execute(`
                    UPDATE RegistrationVerification SET FailedAttempts = FailedAttempts + 1 WHERE Email = ?
                `, [account.email]);
                return null;
            }
            const created = await insertUser(connection, account, { role, active: !pending });
            if (pending) {
                await connection.execute(`
                    INSERT INTO PheDuyet (Ma_ND, Ngay_Dang_Ky, Trang_Thai) VALUES (?, UTC_TIMESTAMP(6), 0)
                `, [created.id]);
            }
            await connection.execute('DELETE FROM RegistrationVerification WHERE Email = ?', [account.email]);
            return created;
        });
        if (!user) fail(400, 'Mã xác nhận không đúng.');
        if (pending) return res.status(201).json({ pending: true });
        auth.startSession(req, res, user);
        res.status(201).json({ pending: false, user });
    });

    return router;
};
