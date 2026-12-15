const { Router } = require('express');
const { createHash, randomInt } = require('node:crypto');
const transact = require('../lib/transaction');

const depositType = 'Nạp tiền';
const withdrawalType = 'Rút tiền';
const operationId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const requestTime = "DATE_FORMAT(r.Thoi_Gian, '%Y-%m-%d %H:%i:%s.%f')";
const requestColumns = `CONCAT(r.Ma_ND, ':', ${requestTime}) AS id, r.Loai_Thanh_Toan AS type,
  r.So_Tai_Khoan AS reference, r.So_Tien AS amount, r.Trang_Thai AS status, r.Thoi_Gian AS createdAt,
  r.Ghi_Chu AS note`;

function failure(status, message) {
    return Object.assign(new Error(message), { status, expose: true });
}

function readAmount(value) {
    if (!Number.isSafeInteger(value) || value < 1000 || value > 50_000_000) {
        throw failure(400, 'Số tiền phải là số nguyên từ 1.000 đến 50.000.000 đồng.');
    }
    return value;
}

function readText(value, max) {
    const text = typeof value === 'string' ? value.trim() : '';
    if (Array.from(text).length > max) throw failure(400, `Nội dung tối đa ${max} ký tự.`);
    return text;
}

async function lockWallets(connection, userIds, debitIds = userIds) {
    for (const id of [...new Set(userIds)].sort()) {
        await connection.execute(`
            INSERT INTO ViNguoiDung (Ma_ND, So_Du, Ngay_Mo, Trang_Thai)
            VALUES (?, 0, UTC_TIMESTAMP(6), 1)
            ON DUPLICATE KEY UPDATE Ma_ND = ViNguoiDung.Ma_ND`, [id]);
        const [[wallet]] = await connection.execute(
            'SELECT Trang_Thai AS active FROM ViNguoiDung WHERE Ma_ND = ? FOR UPDATE', [id]
        );
        if (!wallet.active && debitIds.includes(id)) throw failure(403, 'Ví đang bị khóa.');
    }
}

async function changeBalance(connection, id, amount, credit, description) {
    if (credit) {
        await connection.execute('UPDATE ViNguoiDung SET So_Du = So_Du + ? WHERE Ma_ND = ?', [amount, id]);
    } else {
        const [result] = await connection.execute(
            'UPDATE ViNguoiDung SET So_Du = So_Du - ? WHERE Ma_ND = ? AND So_Du >= ?', [amount, id, amount]
        );
        if (!result.affectedRows) throw failure(409, 'Số dư ví không đủ.');
    }
    await connection.execute(`
        INSERT INTO LichSuGiaoDich (Ma_ND, Thoi_Gian, Thu_Vao, So_Tien, So_Du, Ghi_Chu)
        SELECT Ma_ND, UTC_TIMESTAMP(6), ?, ?, So_Du, ? FROM ViNguoiDung WHERE Ma_ND = ?`,
    [Number(credit), amount, description, id]);
}

async function purchaseClass(pool, classId, userId, expectedPrice) {
    await transact(pool, async (connection) => {
        const [[room]] = await connection.execute(`
            SELECT Gia_Tien AS price, Ma_ND AS owner, Trang_Thai AS active
            FROM LopHoc WHERE Ma_Lop = ? FOR UPDATE`, [classId]);
        if (!room?.active) throw failure(404, 'Không tìm thấy lớp học.');
        const [[student]] = await connection.execute(
            'SELECT Trang_Thai AS active, Ma_Loai AS role FROM NguoiDung WHERE Ma_ND = ?', [userId]
        );
        if (student?.role !== '03' || !student.active) throw failure(403, 'Chỉ học sinh được tham gia lớp.');
        const [[membership]] = await connection.execute(
            'SELECT Ma_ND FROM HocSinhThuocLop WHERE Ma_ND = ? AND Ma_Lop = ?', [userId, classId]
        );
        if (membership) return;
        if (Number(room.price) < 0 || (Number(room.price) > 0 && (!room.owner || room.owner === userId))) {
            throw failure(409, 'Học phí của lớp chưa được thiết lập hợp lệ.');
        }
        if (Number(room.price) > 0) {
            if (typeof expectedPrice !== 'string' || expectedPrice !== String(room.price)) {
                throw failure(409, 'Học phí đã thay đổi. Hãy tải lại lớp và xác nhận mức học phí hiện tại.');
            }
            await lockWallets(connection, [userId, room.owner], [userId]);
            await changeBalance(connection, userId, room.price, false, 'Học phí lớp ' + classId);
            await changeBalance(connection, room.owner, room.price, true, 'Nhận học phí lớp ' + classId);
        }
        await connection.execute(`
            INSERT INTO HocSinhThuocLop (Ma_ND, Ma_Lop, Ngay_Tham_Gia)
            VALUES (?, ?, UTC_TIMESTAMP(6))`, [userId, classId]);
    });
}

async function onceOnly(pool, userId, key, kind, values, operation) {
    if (typeof key !== 'string' || !operationId.test(key)) throw failure(400, 'Thiếu mã xác nhận thao tác ví.');
    const fingerprint = createHash('sha256').update(JSON.stringify(values)).digest();
    await transact(pool, async (connection) => {
        await connection.execute(`
            INSERT INTO WalletOperation (Ma_ND, RequestId, Kind, Fingerprint)
            VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE RequestId = WalletOperation.RequestId`,
        [userId, key, kind, fingerprint]);
        const [[request]] = await connection.execute(`
            SELECT Kind AS kind, Fingerprint AS fingerprint, Completed AS completed FROM WalletOperation
            WHERE Ma_ND = ? AND RequestId = ? FOR UPDATE`, [userId, key]);
        if (request.kind !== kind || !request.fingerprint.equals(fingerprint)) {
            throw failure(409, 'Mã xác nhận đã được dùng cho thao tác khác.');
        }
        if (request.completed) return;
        await operation(connection);
        await connection.execute(
            'UPDATE WalletOperation SET Completed = 1 WHERE Ma_ND = ? AND RequestId = ?', [userId, key]
        );
    });
}

function createWallet(pool, { requireUser }, momoMode) {
    const router = Router();

    function requireAdmin(req, res, next) {
        if (req.user.role !== 'admin') return next(failure(403, 'Bạn không có quyền quản trị.'));
        next();
    }

    router.get('/wallet', requireUser, async (req, res) => {
        const id = req.user.id;
        const [[wallet]] = await pool.execute('SELECT So_Du AS balance, Trang_Thai AS active FROM ViNguoiDung WHERE Ma_ND = ?', [id]);
        const [transactions] = await pool.execute(`
            SELECT Thoi_Gian AS createdAt, Thu_Vao AS credit, So_Tien AS amount, So_Du AS balance, Ghi_Chu AS description
            FROM LichSuGiaoDich WHERE Ma_ND = ? ORDER BY Thoi_Gian DESC LIMIT 50`, [id]);
        const [requests] = await pool.execute(`
            SELECT ${requestColumns} FROM YeuCauThanhToan r
            WHERE r.Ma_ND = ? AND r.Loai_Thanh_Toan IN (?, ?) ORDER BY r.Thoi_Gian DESC LIMIT 50`,
        [id, depositType, withdrawalType]);
        const [plans] = await pool.execute(`
            SELECT Ma_Goi AS id, Ten_Goi AS title, Gia_Tien AS price, Hieu_Luc AS days, Mo_Ta AS description
            FROM GoiNangCap ORDER BY Gia_Tien, Ma_Goi`);
        const [[subscription]] = await pool.execute(`
            SELECT p.Ma_Goi AS id, p.Ten_Goi AS title, DATE_ADD(s.Ngay_Dang_Ky, INTERVAL p.Hieu_Luc DAY) AS expiresAt
            FROM TrangThaiNangCap s JOIN GoiNangCap p ON p.Ma_Goi = s.Ma_Goi
            WHERE s.Ma_ND = ? AND DATE_ADD(s.Ngay_Dang_Ky, INTERVAL p.Hieu_Luc DAY) > UTC_TIMESTAMP(6)`, [id]);
        const [momoOrders] = momoMode ? await pool.execute(`
            SELECT OrderId AS id, Amount AS amount, CreatedAt AS createdAt, PaidAt AS confirmedAt
            FROM MomoWalletOrder WHERE Ma_ND = ? AND Environment = ? ORDER BY CreatedAt DESC LIMIT 12`,
        [id, momoMode]) : [[]];
        res.json({ balance: wallet?.balance ?? '0.00', active: Boolean(wallet?.active ?? true), transactions,
            requests, plans, subscription: subscription ?? null, momo: momoMode, momoOrders });
    });

    router.post('/wallet/deposits', requireUser, async (req, res) => {
        const amount = readAmount(req.body?.amount);
        const reference = readText(req.body?.reference, 20).toUpperCase();
        if (!/^[A-Z0-9-]{4,20}$/.test(reference)) throw failure(400, 'Nhập mã giao dịch đã chuyển, từ 4 đến 20 ký tự.');
        try {
            await transact(pool, async (connection) => {
                await connection.execute(
                    'INSERT INTO WalletDepositReference (ReferenceCode, Ma_ND) VALUES (?, ?)', [reference, req.user.id]
                );
                await connection.execute(`
                    INSERT INTO YeuCauThanhToan (Ma_ND, Loai_Thanh_Toan, So_Tai_Khoan, So_Tien, Trang_Thai, Thoi_Gian)
                    VALUES (?, ?, ?, ?, 0, UTC_TIMESTAMP(6))`, [req.user.id, depositType, reference, amount]);
            });
        } catch (error) {
            if (error.code === 'ER_DUP_ENTRY') throw failure(409, 'Mã giao dịch đã được gửi.');
            throw error;
        }
        res.status(201).json({ pending: true });
    });

    router.post('/wallet/withdrawals', requireUser, async (req, res) => {
        const amount = readAmount(req.body?.amount);
        const account = readText(req.body?.account, 20);
        const bank = readText(req.body?.bank, 100);
        if (!/^\d{5,20}$/.test(account) || !bank) throw failure(400, 'Nhập ngân hàng và số tài khoản nhận tiền.');
        await onceOnly(pool, req.user.id, req.body?.requestId, 'withdrawal', [amount, account, bank], async (connection) => {
            await lockWallets(connection, [req.user.id]);
            await changeBalance(connection, req.user.id, amount, false, 'Giữ tiền cho yêu cầu rút ví');
            await connection.execute(`
                INSERT INTO YeuCauThanhToan (Ma_ND, Loai_Thanh_Toan, So_Tai_Khoan, So_Tien, Trang_Thai, Thoi_Gian, Ghi_Chu)
                VALUES (?, ?, ?, ?, 0, UTC_TIMESTAMP(6), ?)`, [req.user.id, withdrawalType, account, amount, bank]);
        });
        res.status(201).json({ pending: true });
    });

    router.get('/admin/wallet-requests', requireUser, requireAdmin, async (req, res) => {
        const [requests] = await pool.execute(`
            SELECT ${requestColumns}, CONCAT_WS(' ', u.Ho_Lot, u.Ten) AS name
            FROM YeuCauThanhToan r JOIN NguoiDung u ON u.Ma_ND = r.Ma_ND
            WHERE r.Trang_Thai = 0 AND r.Loai_Thanh_Toan IN (?, ?)
            ORDER BY r.Thoi_Gian, r.Ma_ND LIMIT 100`, [depositType, withdrawalType]);
        res.json({ requests });
    });

    router.post('/admin/wallet-requests/:id/decision', requireUser, requireAdmin, async (req, res) => {
        const match = /^([a-z\d]{7}):(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{6})$/i.exec(req.params.id);
        if (!match || typeof req.body?.approve !== 'boolean') throw failure(400, 'Yêu cầu duyệt không hợp lệ.');
        const [, id, time] = match;
        const note = readText(req.body.note, 90);
        const approve = req.body.approve;
        await transact(pool, async (connection) => {
            const [[request]] = await connection.execute(`
                SELECT Loai_Thanh_Toan AS type, So_Tien AS amount, Trang_Thai AS status, Ghi_Chu AS note
                FROM YeuCauThanhToan WHERE Ma_ND = ? AND Thoi_Gian = ? FOR UPDATE`, [id, time]);
            if (!request || ![depositType, withdrawalType].includes(request.type)) throw failure(404, 'Không tìm thấy yêu cầu.');
            if (request.status !== 0) throw failure(409, 'Yêu cầu đã được xử lý.');
            if ((approve && request.type === depositType) || (!approve && request.type === withdrawalType)) {
                await lockWallets(connection, [id], []);
                await changeBalance(connection, id, request.amount, true,
                    approve ? 'Đã đối soát giao dịch nạp ví' : 'Hoàn tiền cho yêu cầu rút bị từ chối');
            }
            const detail = Array.from([request.note, note].filter(Boolean).join(' · ')).slice(0, 200).join('');
            await connection.execute(`
                UPDATE YeuCauThanhToan SET Trang_Thai = ?, Ghi_Chu = ?
                WHERE Ma_ND = ? AND Thoi_Gian = ?`, [approve ? 1 : 2, detail || null, id, time]);
        });
        res.json({ processed: true });
    });

    router.post('/wallet/plans/:id/subscribe', requireUser, async (req, res) => {
        const planId = Number(req.params.id);
        if (!Number.isInteger(planId) || planId < 1 || planId > 2_147_483_647) throw failure(404, 'Không tìm thấy gói.');
        const userId = req.user.id;
        await onceOnly(pool, userId, req.body?.requestId, 'subscription', [planId], async (connection) => {
            await lockWallets(connection, [userId]);
            const [[plan]] = await connection.execute(`
                SELECT Ma_Goi AS id, Gia_Tien AS price, Hieu_Luc AS days
                FROM GoiNangCap WHERE Ma_Goi = ?`, [planId]);
            if (!plan || plan.days < 1 || Number(plan.price) < 1) throw failure(404, 'Không tìm thấy gói đang bán.');
            const [[subscription]] = await connection.execute(`
                SELECT s.Ma_Goi AS id, DATE_ADD(s.Ngay_Dang_Ky, INTERVAL p.Hieu_Luc DAY) AS expiresAt
                FROM TrangThaiNangCap s JOIN GoiNangCap p ON p.Ma_Goi = s.Ma_Goi
                WHERE s.Ma_ND = ? AND DATE_ADD(s.Ngay_Dang_Ky, INTERVAL p.Hieu_Luc DAY) > UTC_TIMESTAMP(6)`, [userId]);
            if (subscription && subscription.id !== planId) throw failure(409, 'Gói hiện tại còn hiệu lực.');
            await changeBalance(connection, userId, plan.price, false, 'Mua gói nâng cấp ' + planId);
            await connection.execute(`
                INSERT INTO TrangThaiNangCap (Ma_ND, Ma_Goi, Ngay_Dang_Ky)
                VALUES (?, ?, COALESCE(?, UTC_TIMESTAMP(6))) AS incoming
                ON DUPLICATE KEY UPDATE Ma_Goi = incoming.Ma_Goi, Ngay_Dang_Ky = incoming.Ngay_Dang_Ky`,
            [userId, planId, subscription?.expiresAt ?? null]);
        });
        res.json({ subscribed: true });
    });

    router.post('/admin/wallet-plans', requireUser, requireAdmin, async (req, res) => {
        const title = readText(req.body?.title, 10);
        const description = readText(req.body?.description, 100);
        const amount = readAmount(req.body?.price);
        const days = req.body?.days;
        if (!title || !Number.isInteger(days) || days < 1 || days > 365) {
            throw failure(400, 'Nhập tên gói và số ngày từ 1 đến 365.');
        }
        const id = randomInt(1_000_000, 2_147_483_647);
        await pool.execute(`
            INSERT INTO GoiNangCap (Ma_Goi, Ten_Goi, Gia_Tien, Hieu_Luc, Mo_Ta) VALUES (?, ?, ?, ?, ?)`,
        [id, title, amount, days, description || null]);
        res.status(201).json({ id });
    });

    return router;
}

module.exports = { createWallet, purchaseClass, transact, lockWallets, changeBalance, readAmount, failure };
