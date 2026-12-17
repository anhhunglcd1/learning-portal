const path = require('node:path');
const express = require('express');
const pool = require('./db');
const createEmailSender = require('./lib/email');
const { createAuth } = require('./routes/auth');
const createRegistration = require('./routes/registration');
const createClasses = require('./routes/classes');
const createExams = require('./routes/exams');
const createAccountServices = require('./routes/account-services');
const createCommunity = require('./routes/community');
const { createWallet } = require('./routes/wallet');
const createMomo = require('./routes/momo');

const app = express();
const port = Number(process.env.PORT || 3000);
const host = process.env.HOST || '127.0.0.1';
const auth = createAuth(pool);
const sendEmail = createEmailSender();
const momo = createMomo(pool, auth);

app.disable('x-powered-by');
app.use((req, res, next) => {
    res.set({
        'Content-Security-Policy': "default-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'same-origin'
    });
    next();
});
const parseJson = express.json({ limit: '128kb' });
const parseDiscussion = express.json({ limit: '6mb' });
const parseMomo = express.json({
    limit: '128kb',
    reviver(key, value, context) {
        return key === 'transId' && typeof value === 'number' && !Number.isSafeInteger(value)
            ? context?.source ?? value : value;
    }
});
app.use((req, res, next) => {
    if (req.method === 'POST' && /^\/api\/payments\/momo\/ipn\/?$/i.test(req.path)) return parseMomo(req, res, next);
    const upload = req.method === 'POST' && /^\/api\/classes\/[^/]+\/posts(?:\/[^/]+\/comments)?\/?$/i.test(req.path);
    return (upload ? parseDiscussion : parseJson)(req, res, next);
});

app.get('/health', async (req, res) => {
    try {
        const [[row]] = await pool.query('SELECT DATABASE() AS schemaName');
        res.json({ status: 'ok', database: row.schemaName });
    } catch (error) {
        console.error('MySQL:', error.code || 'CONNECTION_FAILED');
        res.status(503).json({ status: 'unavailable', database: 'mysql' });
    }
});

app.get('/payment-return', (req, res) => {
    res.set('Referrer-Policy', 'no-referrer').redirect('/#wallet');
});

app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && !req.is('application/json')) {
        return res.status(415).json({ error: 'Yêu cầu cần gửi dữ liệu JSON.' });
    }
    next();
}, auth.router, createRegistration(pool, auth, sendEmail), createAccountServices(pool, auth, sendEmail),
createCommunity(pool, auth), createClasses(pool, auth), createExams(pool, auth), createWallet(pool, auth, momo.mode), momo.router);
app.use('/api', (req, res) => {
    res.status(404).json({ error: 'Không tìm thấy đường dẫn.' });
});
app.use(express.static(path.join(__dirname, 'public')));

app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === 'entity.parse.failed') {
        return res.status(400).json({ error: 'Dữ liệu JSON không hợp lệ.' });
    }
    if (error.type === 'entity.too.large') {
        return res.status(413).json({ error: 'Dữ liệu gửi lên quá lớn.' });
    }
    if (error.status >= 400 && (error.status < 500 || (error.expose && error.status < 600))) {
        return res.status(error.status).json({ error: error.message });
    }
    if (['ECONNREFUSED', 'ETIMEDOUT', 'ER_ACCESS_DENIED_ERROR', 'ER_DBACCESS_DENIED_ERROR', 'ER_BAD_DB_ERROR'].includes(error.code)) {
        console.error('MySQL:', error.code);
        return res.status(503).json({ error: 'Chưa kết nối được MySQL. Kiểm tra cấu hình trong .env.' });
    }
    console.error('Lỗi ứng dụng:', error.code || error.name);
    res.status(500).json({ error: 'Có lỗi xảy ra. Vui lòng thử lại.' });
});

app.listen(port, host, (error) => {
    if (error) {
        console.error('Không thể khởi động máy chủ:', error.code || error.name);
        process.exitCode = 1;
        return;
    }
    console.log(`Dạy Học Trực Tuyến đang chạy tại http://${host}:${port}`);
});
