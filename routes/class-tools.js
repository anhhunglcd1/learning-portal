const { randomBytes } = require('node:crypto')
const { readAttachments, removeAttachments, sendAttachment } = require('./class-attachments')
const registerClassChapters = require('./class-chapters')
const registerClassVideos = require('./class-videos')

module.exports = function registerClassTools(router, pool, { requireUser, getClass, inTransaction, cleanText, fail }) {
    function requireAdmin(req, res, next) {
        if (req.user.role !== 'admin') fail(403, 'Bạn cần có quyền quản trị.')
        next()
    }

    registerClassChapters(router, pool, { requireUser, getClass, inTransaction, cleanText, fail })
    registerClassVideos(router, pool, { requireUser, requireAdmin, getClass, cleanText, fail })

    function manages(room, user) {
        return room.ownerId === user.id || user.role === 'admin'
    }

    function allowWrite(room, user) {
        if (!room.active) fail(409, 'Lớp học đã bị khóa.')
        if (!(room.ownerId === user.id || room.enrolled)) fail(403, 'Bạn cần tham gia lớp.')
    }

    function checkBoolean(value, label) {
        if (typeof value !== 'boolean') fail(400, `${label} chưa hợp lệ.`)
        return value
    }

    function checkStamp(stamp) {
        if (typeof stamp !== 'string' || !/^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{6}$/.test(stamp)) {
            fail(400, 'Thời gian bình luận chưa hợp lệ.')
        }
        return stamp
    }

    async function lockPost(connection, room, id) {
        const [[post]] = await connection.execute(
            `SELECT p.Ma_ND AS authorId, p.Trang_Thai AS visible, p.Dinh_Kem AS attachments
             FROM BaiDang p JOIN LopHoc c ON c.Ma_Lop = p.Ma_Lop
             WHERE p.Ma_Lop = ? AND p.Ma_Bai = ? AND c.Trang_Thai = 1
             FOR UPDATE`,
            [room.id, id]
        )
        if (!post) fail(404, 'Không tìm thấy bài đăng đang hoạt động.')
        return post
    }

    router.get('/class-tags', async (req, res) => {
        const [rows] = await pool.execute('SELECT DISTINCT Ten_Tag AS name FROM Tag ORDER BY Ten_Tag')
        res.json({ tags: rows.map(row => row.name) })
    })

    router.get('/classes/:id/reviews', async (req, res) => {
        const room = await getClass(req.params.id, null)
        const [reviews] = await pool.execute(
            `SELECT r.Ma_DG AS id, r.Muc_Do AS rating, r.Ghi_Chu AS body, r.Thoi_Gian AS createdAt,
                    CONCAT_WS(' ', NULLIF(u.Ho_Lot, ''), u.Ten) AS author
             FROM DanhGiaLop r LEFT JOIN NguoiDung u ON u.Ma_ND = r.Ma_ND
             WHERE r.Ma_Lop = ? ORDER BY r.Thoi_Gian DESC, r.Ma_DG DESC LIMIT 30`,
            [room.id]
        )
        res.json({ reviews })
    })

    router.post('/classes/:id/reviews', requireUser, async (req, res) => {
        const room = await getClass(req.params.id, req.user)
        const { rating } = req.body ?? {}
        const body = cleanText(req.body?.body, 'Nhận xét', 500, true)
        if (!Number.isInteger(rating) || rating < 1 || rating > 5) fail(400, 'Chọn từ 1 đến 5 sao.')

        await inTransaction(pool, async (connection) => {
            const [[locked]] = await connection.execute(
                `SELECT c.Ma_Lop FROM LopHoc c JOIN HocSinhThuocLop m ON m.Ma_Lop = c.Ma_Lop
                 WHERE c.Ma_Lop = ? AND c.Trang_Thai = 1 AND m.Ma_ND = ? FOR UPDATE`,
                [room.id, req.user.id]
            )
            if (!locked || req.user.role !== 'student') fail(403, 'Chỉ học sinh trong lớp được đánh giá.')
            const [[existing]] = await connection.execute(
                `SELECT Ma_DG AS id FROM DanhGiaLop WHERE Ma_Lop = ? AND Ma_ND = ?
                 ORDER BY Thoi_Gian DESC, Ma_DG DESC LIMIT 1`,
                [room.id, req.user.id]
            )
            if (existing) {
                await connection.execute(
                    'UPDATE DanhGiaLop SET Muc_Do = ?, Ghi_Chu = ?, Thoi_Gian = UTC_TIMESTAMP(6) WHERE Ma_DG = ?',
                    [rating, body, existing.id]
                )
            } else {
                await connection.execute(
                    `INSERT INTO DanhGiaLop (Ma_DG, Ma_ND, Ma_Lop, Muc_Do, Ghi_Chu, Thoi_Gian)
                     VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(6))`,
                    [randomBytes(8).toString('hex').slice(0, 15), req.user.id, room.id, rating, body]
                )
            }
        })
        res.json({ saved: true })
    })

    router.get('/classes/:id/stats', requireUser, async (req, res) => {
        const room = await getClass(req.params.id, req.user)
        if (!manages(room, req.user)) fail(403, 'Chỉ người quản lý lớp được xem thống kê.')

        const [[stats]] = await pool.execute(
            `SELECT (SELECT COUNT(*) FROM HocSinhThuocLop WHERE Ma_Lop = ?) AS members,
                    (SELECT COUNT(*) FROM BaiDang WHERE Ma_Lop = ? AND Trang_Thai = 1) AS posts,
                    (SELECT COUNT(*) FROM LichSuTruyCap WHERE Ma_Lop = ?) AS views`,
            [room.id, room.id, room.id]
        )
        const [activity] = await pool.execute(
            `SELECT 'members' AS metric, DATE_FORMAT(Ngay_Tham_Gia, '%Y-%m-%d') AS day, COUNT(*) AS total
             FROM HocSinhThuocLop WHERE Ma_Lop = ? AND Ngay_Tham_Gia >= UTC_DATE() - INTERVAL 6 DAY GROUP BY day
             UNION ALL
             SELECT 'posts', DATE_FORMAT(Thoi_Gian, '%Y-%m-%d'), COUNT(*)
             FROM BaiDang WHERE Ma_Lop = ? AND Trang_Thai = 1 AND Thoi_Gian >= UTC_DATE() - INTERVAL 6 DAY
             GROUP BY DATE_FORMAT(Thoi_Gian, '%Y-%m-%d')
             UNION ALL
             SELECT 'views', DATE_FORMAT(Thoi_Gian, '%Y-%m-%d'), COUNT(*)
             FROM LichSuTruyCap WHERE Ma_Lop = ? AND Thoi_Gian >= UTC_DATE() - INTERVAL 6 DAY
             GROUP BY DATE_FORMAT(Thoi_Gian, '%Y-%m-%d')
             ORDER BY day DESC, metric`,
            [room.id, room.id, room.id]
        )
        res.json({ stats, activity })
    })

    router.patch('/classes/:id/posts/:postId', requireUser, async (req, res) => {
        const room = await getClass(req.params.id, req.user)
        const managesClass = manages(room, req.user)
        if (!managesClass) allowWrite(room, req.user)
        const changesBody = Object.hasOwn(req.body ?? {}, 'body')
        const changesVisibility = Object.hasOwn(req.body ?? {}, 'active')
        if (!changesBody && !changesVisibility) fail(400, 'Vui lòng nhập thông tin cần sửa.')
        const body = changesBody ? cleanText(req.body.body, 'Nội dung bài đăng', 500) : null
        const active = changesVisibility ? checkBoolean(req.body.active, 'Trạng thái bài đăng') : null

        await inTransaction(pool, async (connection) => {
            const post = await lockPost(connection, room, req.params.postId)
            if (!managesClass && post.authorId !== req.user.id) fail(403, 'Bạn không có quyền sửa bài đăng.')
            await connection.execute(
                `UPDATE BaiDang SET Noi_Dung = COALESCE(?, Noi_Dung), Trang_Thai = COALESCE(?, Trang_Thai)
                 WHERE Ma_Bai = ?`, [body, active, req.params.postId]
            )
            if (active === false) await connection.execute('DELETE FROM Ghim WHERE Ma_Bai = ?', [req.params.postId])
        })
        res.json({ saved: true })
    })

    router.delete('/classes/:id/posts/:postId', requireUser, async (req, res) => {
        const room = await getClass(req.params.id, req.user)
        const managesClass = manages(room, req.user)
        if (!managesClass) allowWrite(room, req.user)
        const id = req.params.postId
        const files = await inTransaction(pool, async (connection) => {
            const post = await lockPost(connection, room, id)
            if (!managesClass && post.authorId !== req.user.id) fail(403, 'Bạn không có quyền xóa bài đăng.')
            const [comments] = await connection.execute('SELECT Dinh_Kem AS attachments FROM BinhLuan WHERE Ma_Bai = ?', [id])
            await connection.execute('DELETE FROM Ghim WHERE Ma_Bai = ?', [id])
            await connection.execute('DELETE FROM CamXuc WHERE Ma_Bai = ?', [id])
            await connection.execute('DELETE FROM BinhLuan WHERE Ma_Bai = ?', [id])
            await connection.execute('DELETE FROM BaiDang WHERE Ma_Bai = ?', [id])
            return [post, ...comments].flatMap(row => readAttachments(row.attachments))
        })
        await removeAttachments(files)
        res.json({ deleted: true })
    })

    router.put('/classes/:id/posts/:postId/pin', requireUser, async (req, res) => {
        const room = await getClass(req.params.id, req.user)
        if (!manages(room, req.user)) fail(403, 'Chỉ người quản lý lớp được ghim bài đăng.')
        const pinned = checkBoolean(req.body?.pinned, 'Trạng thái ghim')
        await inTransaction(pool, async (connection) => {
            const post = await lockPost(connection, room, req.params.postId)
            if (pinned && !post.visible) fail(409, 'Hiện bài đăng trước khi ghim.')
            if (pinned) {
                await connection.execute(
                    `INSERT INTO Ghim (Ma_Bai, Thoi_Gian) VALUES (?, UTC_TIMESTAMP(6))
                     ON DUPLICATE KEY UPDATE Thoi_Gian = Ghim.Thoi_Gian`, [req.params.postId]
                )
            } else {
                await connection.execute('DELETE FROM Ghim WHERE Ma_Bai = ?', [req.params.postId])
            }
        })
        res.json({ pinned })
    })

    router.put('/classes/:id/posts/:postId/reaction', requireUser, async (req, res) => {
        const room = await getClass(req.params.id, req.user)
        allowWrite(room, req.user)
        const reacted = checkBoolean(req.body?.reacted, 'Trạng thái lượt thích')
        await inTransaction(pool, async (connection) => {
            const post = await lockPost(connection, room, req.params.postId)
            if (!post.visible) fail(404, 'Không tìm thấy bài đăng đang hiển thị.')
            if (reacted) {
                await connection.execute(
                    `INSERT INTO CamXuc (Ma_ND, Ma_Bai, Thoi_Gian) VALUES (?, ?, UTC_TIMESTAMP(6))
                     ON DUPLICATE KEY UPDATE Thoi_Gian = CamXuc.Thoi_Gian`, [req.user.id, req.params.postId]
                )
            } else {
                await connection.execute('DELETE FROM CamXuc WHERE Ma_ND = ? AND Ma_Bai = ?', [req.user.id, req.params.postId])
            }
        })
        res.json({ reacted })
    })

    router.delete('/classes/:id/posts/:postId/comments', requireUser, async (req, res) => {
        const room = await getClass(req.params.id, req.user)
        const managesClass = manages(room, req.user)
        if (!managesClass) allowWrite(room, req.user)
        const author = cleanText(req.body?.authorId, 'Mã người dùng', 7)
        const stamp = checkStamp(req.body?.stamp)
        if (!managesClass && author !== req.user.id) fail(403, 'Bạn không có quyền xóa bình luận.')
        const files = await inTransaction(pool, async (connection) => {
            await lockPost(connection, room, req.params.postId)
            const conditions = 'WHERE Ma_Bai = ? AND Ma_ND = ? AND Thoi_Gian = ?'
            const values = [req.params.postId, author, stamp]
            const [[comment]] = await connection.execute(
                'SELECT Dinh_Kem AS attachments FROM BinhLuan ' + conditions + ' FOR UPDATE', values
            )
            if (!comment) fail(404, 'Không tìm thấy bình luận.')
            await connection.execute('DELETE FROM BinhLuan ' + conditions, values)
            return readAttachments(comment.attachments)
        })
        await removeAttachments(files)
        res.json({ deleted: true })
    })

    router.get('/classes/:id/posts/:postId/attachments/:fileId', requireUser, async (req, res, next) => {
        const room = await getClass(req.params.id, req.user)
        const managesClass = manages(room, req.user)
        if (!(managesClass || room.enrolled)) fail(403, 'Bạn cần tham gia lớp để tải tệp.')
        const [[post]] = await pool.execute(
            `SELECT Dinh_Kem AS attachments FROM BaiDang
             WHERE Ma_Bai = ? AND Ma_Lop = ? AND (Trang_Thai = 1 OR ? = 1 OR Ma_ND = ?)`,
            [req.params.postId, room.id, Number(managesClass), req.user.id]
        )
        if (!post) fail(404, 'Không tìm thấy bài đăng.')
        let files = post.attachments
        if (req.query.authorId !== undefined || req.query.stamp !== undefined) {
            const author = cleanText(req.query.authorId, 'Mã người dùng', 7)
            const stamp = checkStamp(req.query.stamp)
            const [[comment]] = await pool.execute(
                'SELECT Dinh_Kem AS attachments FROM BinhLuan WHERE Ma_Bai = ? AND Ma_ND = ? AND Thoi_Gian = ?',
                [req.params.postId, author, stamp]
            )
            files = comment?.attachments
        }
        sendAttachment(res, next, files, req.params.fileId, fail)
    })

    router.post('/classes/:id/reports', requireUser, async (req, res) => {
        const room = await getClass(req.params.id, req.user)
        const reason = cleanText(req.body?.reason, 'Lý do báo cáo', 150)
        const note = cleanText(req.body?.note, 'Chi tiết', 500, true)
        const postId = cleanText(req.body?.postId, 'Mã bài đăng', 15, true)
        if (postId) {
            allowWrite(room, req.user)
            const [[post]] = await pool.execute(
                'SELECT Ma_Bai FROM BaiDang WHERE Ma_Bai = ? AND Ma_Lop = ? AND Trang_Thai = 1', [postId, room.id]
            )
            if (!post) fail(404, 'Không tìm thấy bài đăng.')
        }
        await pool.execute(
            `INSERT INTO BaoCao (Ma_Bao_Cao, Ma_ND, Chi_Muc, Noi_Dung, Ghi_Chu, Thoi_Gian)
             VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(6))`,
            [randomBytes(5).toString('hex'), req.user.id, postId || room.id, reason, note]
        )
        res.status(201).json({ submitted: true })
    })

    router.get('/admin/classes', requireUser, requireAdmin, async (req, res) => {
        const term = cleanText(req.query.q, 'Từ khóa', 100, true) || ''
        const [classes] = await pool.execute(
            `SELECT c.Ma_Lop AS id, c.Ten_Lop AS title, c.Trang_Thai AS active,
                    CONCAT_WS(' ', NULLIF(t.Ho_Lot, ''), t.Ten) AS teacher
             FROM LopHoc c LEFT JOIN NguoiDung t ON t.Ma_ND = c.Ma_ND
             WHERE LOCATE(?, c.Ten_Lop) > 0 OR LOCATE(?, c.Ma_Lop) > 0
             ORDER BY c.Ngay_Tao DESC, c.Ma_Lop DESC LIMIT 100`,
            [term, term]
        )
        res.json({ classes })
    })

    router.patch('/admin/classes/:id', requireUser, requireAdmin, async (req, res) => {
        const room = await getClass(req.params.id, req.user)
        const active = checkBoolean(req.body?.active, 'Trạng thái lớp')
        await pool.execute('UPDATE LopHoc SET Trang_Thai = ? WHERE Ma_Lop = ?', [active, room.id])
        res.json({ active })
    })

    router.get('/admin/class-reports', requireUser, requireAdmin, async (req, res) => {
        const [reports] = await pool.execute(
            `SELECT r.Ma_Bao_Cao AS id, r.Noi_Dung AS reason, r.Ghi_Chu AS note, r.Thoi_Gian AS createdAt,
                    r.Chi_Muc AS target, p.Ma_Bai AS postId, p.Noi_Dung AS postBody,
                    c.Ma_Lop AS classId, COALESCE(c.Ten_Lop, 'Nội dung đã xóa') AS classTitle,
                    CONCAT_WS(' ', NULLIF(u.Ho_Lot, ''), u.Ten) AS reporter
             FROM BaoCao r LEFT JOIN NguoiDung u ON u.Ma_ND = r.Ma_ND
             LEFT JOIN BaiDang p ON p.Ma_Bai = r.Chi_Muc
             LEFT JOIN LopHoc c ON c.Ma_Lop = COALESCE(p.Ma_Lop, r.Chi_Muc)
             WHERE c.Ma_Lop IS NOT NULL OR CHAR_LENGTH(r.Chi_Muc) IN (11, 15)
             ORDER BY r.Thoi_Gian DESC, r.Ma_Bao_Cao DESC LIMIT 100`
        )
        res.json({ reports })
    })

    router.post('/admin/class-reports/:id/resolve', requireUser, requireAdmin, async (req, res) => {
        const response = cleanText(req.body?.response, 'Phản hồi', 500, true)
        await inTransaction(pool, async (connection) => {
            const [[report]] = await connection.execute(
                `SELECT r.Ma_ND AS reporterId, c.Ma_Lop AS classId
                 FROM BaoCao r LEFT JOIN BaiDang p ON p.Ma_Bai = r.Chi_Muc
                 LEFT JOIN LopHoc c ON c.Ma_Lop = COALESCE(p.Ma_Lop, r.Chi_Muc)
                 WHERE r.Ma_Bao_Cao = ? AND (c.Ma_Lop IS NOT NULL OR CHAR_LENGTH(r.Chi_Muc) IN (11, 15))
                 FOR UPDATE`, [req.params.id]
            )
            if (!report) fail(404, 'Không tìm thấy báo cáo.')
            if (response && report.reporterId) {
                await connection.execute(
                    `INSERT INTO ThongBao (Ma_TB, Ma_ND, Loai_TB, Tieu_De, Noi_Dung, Thoi_Gian, Trang_Thai, Lien_Ket)
                     VALUES (?, ?, 'baocao', 'Phản hồi báo cáo', ?, UTC_TIMESTAMP(6), 0, ?)`,
                    [randomBytes(5).toString('base64url').slice(0, 5), report.reporterId, response,
                        report.classId ? '#lop/' + encodeURIComponent(report.classId) : null]
                )
            }
            await connection.execute('DELETE FROM BaoCao WHERE Ma_Bao_Cao = ?', [req.params.id])
        })
        res.json({ resolved: true })
    })
}
