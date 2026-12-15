const { createHmac, randomUUID, timingSafeEqual } = require('node:crypto');
const { Router } = require('express');
const { transact, lockWallets, changeBalance, readAmount, failure } = require('./wallet');

const createFields = ['accessKey', 'amount', 'extraData', 'ipnUrl', 'orderId', 'orderInfo', 'partnerCode',
    'redirectUrl', 'requestId', 'requestType'];
const ipnFields = ['accessKey', 'amount', 'extraData', 'message', 'orderId', 'orderInfo', 'orderType',
    'partnerCode', 'payType', 'requestId', 'responseTime', 'resultCode', 'transId'];
const orderInfo = 'Nạp ví Dạy Học Trực Tuyến';

function readConfig() {
    const { MOMO_PARTNER_CODE: partnerCode, MOMO_ACCESS_KEY: accessKey, MOMO_SECRET_KEY: secretKey,
        MOMO_IPN_URL: ipnUrl, APP_ORIGIN: appOrigin, MOMO_MODE } = process.env;
    if (!partnerCode || !accessKey || !secretKey || !ipnUrl || !appOrigin) return null;
    const callback = URL.parse(ipnUrl);
    const origin = URL.parse(appOrigin);
    if (callback?.protocol !== 'https:' || callback.pathname !== '/api/payments/momo/ipn' ||
        !origin || !['http:', 'https:'].includes(origin.protocol)) return null;
    const environment = MOMO_MODE === 'production' ? 'production' : 'test';
    const gateway = environment === 'production' ? 'https://payment.momo.vn' : 'https://test-payment.momo.vn';
    return { partnerCode, accessKey, secretKey, ipnUrl: callback.href, redirectUrl: origin.origin + '/payment-return',
        environment, gateway };
}

function sign(config, fields, data) {
    const raw = fields.map((key) => `${key}=${key === 'accessKey' ? config.accessKey : data[key]}`).join('&');
    return createHmac('sha256', config.secretKey).update(raw).digest();
}

function createMomo(pool, { requireUser }) {
    const router = Router();
    const config = readConfig();

    router.post('/wallet/momo', requireUser, async (req, res) => {
        if (!config) throw failure(503, 'MoMo chưa được cấu hình trên máy chủ.');
        const amount = readAmount(req.body?.amount);
        const orderId = randomUUID();
        await pool.execute(`
            INSERT INTO MomoWalletOrder (OrderId, Ma_ND, Amount, Environment) VALUES (?, ?, ?, ?)`,
        [orderId, req.user.id, amount, config.environment]);
        const payload = {
            partnerCode: config.partnerCode, requestType: 'captureWallet', ipnUrl: config.ipnUrl,
            redirectUrl: config.redirectUrl, requestId: orderId, orderId, orderInfo, amount, extraData: '',
            autoCapture: true, lang: 'vi'
        };
        payload.signature = sign(config, createFields, payload).toString('hex');
        const response = await fetch(config.gateway + '/v2/gateway/api/create', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
            signal: AbortSignal.timeout(32_000), redirect: 'error'
        }).catch(() => null);
        const result = await response?.json().catch(() => null);
        const payment = typeof result?.payUrl === 'string' ? URL.parse(result.payUrl) : null;
        if (!response?.ok || result?.resultCode !== 0 || payment?.origin !== config.gateway) {
            throw failure(502, 'Cổng MoMo chưa tạo được giao dịch.');
        }
        res.status(201).json({ payUrl: payment.href });
    });

    router.post('/payments/momo/ipn', async (req, res) => {
        if (!config) throw failure(503, 'MoMo chưa được cấu hình trên máy chủ.');
        const data = req.body ?? {};
        const validFields = ipnFields.filter((key) => key !== 'accessKey').every((key) =>
            typeof data[key] === 'string' || (typeof data[key] === 'number' && Number.isSafeInteger(data[key])));
        if (!validFields || typeof data.signature !== 'string' || !/^[0-9a-f]{64}$/i.test(data.signature) ||
            data.partnerCode !== config.partnerCode ||
            data.requestId !== data.orderId || data.orderInfo !== orderInfo || data.extraData !== '' ||
            !timingSafeEqual(sign(config, ipnFields, data), Buffer.from(data.signature, 'hex'))) {
            throw failure(400, 'Chữ ký hoặc dữ liệu MoMo không hợp lệ.');
        }
        const amount = readAmount(Number(data.amount));
        if (Number(data.resultCode) === 0) {
            const transaction = String(data.transId);
            if (!/^\d{1,30}$/.test(transaction) || transaction === '0') throw failure(400, 'Mã giao dịch không hợp lệ.');
            await transact(pool, async (connection) => {
                const [[order]] = await connection.execute(`
                    SELECT Ma_ND AS id, Amount AS amount, Environment AS environment, PaidAt AS paidAt,
                           ProviderTransaction AS providerTransaction
                    FROM MomoWalletOrder WHERE OrderId = ? FOR UPDATE`, [data.orderId]);
                if (!order || order.environment !== config.environment || Number(order.amount) !== amount ||
                    (order.paidAt && order.providerTransaction !== transaction)) {
                    throw failure(409, 'Kết quả MoMo không khớp giao dịch.');
                }
                if (order.paidAt) return;
                if (order.environment === 'production') {
                    await lockWallets(connection, [order.id], []);
                    await changeBalance(connection, order.id, amount, true, 'Nạp ví qua MoMo');
                }
                await connection.execute(`
                    UPDATE MomoWalletOrder SET PaidAt = UTC_TIMESTAMP(6), ProviderTransaction = ? WHERE OrderId = ?`,
                [transaction, data.orderId]);
            });
        }
        res.status(204).end();
    });

    return { router, mode: config?.environment ?? null };
}

module.exports = createMomo;
