const { randomBytes } = require('node:crypto')
const { Router } = require('express')
const inTransaction = require('../lib/transaction')
const registerClassTools = require('./class-tools')
const { parseAttachments, readAttachments, persistAttachments } = require('./class-attachments')

const classSelect = `
    SELECT c.Ma_Lop AS id, c.Ten_Lop AS title, c.Bi_Danh AS alias,
           c.Mo_Ta AS description, c.Ngay_Tao AS createdAt,
           c.Ma_ND AS ownerId, c.Trang_Thai AS active,
           CONCAT_WS(' ', NULLIF(teacher.Ho_Lot, ''), teacher.Ten) AS teacher,
           membership.Ma_ND IS NOT NULL AS enrolled,
           (SELECT COUNT(*) FROM HocSinhThuocLop WHERE Ma_Lop = c.Ma_Lop) AS memberCount,
           (SELECT JSON_ARRAYAGG(t.Ten_Tag)
            FROM LopThuocTag class_tag JOIN Tag t ON t.Ma_Tag = class_tag.Ma_Tag
            WHERE class_tag.Ma_Lop = c.Ma_Lop) AS tags,
           (SELECT AVG(Muc_Do) FROM DanhGiaLop WHERE Ma_Lop = c.Ma_Lop) AS rating,
           (SELECT COUNT(*) FROM DanhGiaLop WHERE Ma_Lop = c.Ma_Lop) AS ratingCount
    FROM LopHoc c
    LEFT JOIN NguoiDung teacher ON teacher.Ma_ND = c.Ma_ND
    LEFT JOIN HocSinhThuocLop membership
        ON membership.Ma_Lop = c.Ma_Lop AND membership.Ma_ND = ?
`

const canWriteFeed = `
    (c.Ma_ND = ? OR EXISTS (
        SELECT 1 FROM HocSinhThuocLop membership
        WHERE membership.Ma_Lop = c.Ma_Lop AND membership.Ma_ND = ?
    ))
`

function fail(status, message) {
    throw Object.assign(new Error(message), { status })
}

function cleanText(value, name, limit, optional = false) {
    if (value == null && optional) return null
    if (typeof value !== 'string') fail(400, `${name} phải là văn bản.`)

    const cleaned = value.trim()
    if (!cleaned && !optional) fail(400, `Vui lòng nhập ${name.toLowerCase()}.`)
    if ([...cleaned].length > limit) fail(400, `${name} tối đa ${limit} ký tự.`)
    return cleaned || null
}

function classMetadata(input) {
    const metadata = {}
    if (Object.hasOwn(input, 'alias')) {
        metadata.alias = cleanText(input.alias, 'Đường dẫn lớp', 20, true)
        if (metadata.alias && !/^[a-z0-9][a-z0-9-]*$/i.test(metadata.alias)) {
            fail(400, 'Đường dẫn lớp chỉ dùng chữ cái, chữ số và dấu gạch ngang.')
        }
    }
    if (Object.hasOwn(input, 'tags')) {
        if (!Array.isArray(input.tags) || input.tags.length > 8) {
            fail(400, 'Mỗi lớp có thể chọn tối đa 8 chủ đề.')
        }
        const tags = input.tags.map(tag => cleanText(tag, 'Chủ đề', 30))
        metadata.tags = [...new Map(tags.map(tag => [tag.toLocaleLowerCase('vi-VN'), tag])).values()]
    }
    return metadata
}

async function saveTags(connection, classId, tags) {
    await connection.execute('DELETE FROM LopThuocTag WHERE Ma_Lop = ?', [classId])
    for (const name of tags) {
        const [[tag]] = await connection.execute(
            'SELECT Ma_Tag AS id FROM Tag WHERE Ten_Tag = ? ORDER BY Ma_Tag LIMIT 1', [name]
        )
        const id = tag?.id || randomBytes(5).toString('base64url').slice(0, 5)
        if (!tag) await connection.execute('INSERT INTO Tag (Ma_Tag, Ten_Tag) VALUES (?, ?)', [id, name])
        await connection.execute('INSERT INTO LopThuocTag (Ma_Lop, Ma_Tag) VALUES (?, ?)', [classId, id])
    }
}

function formatClass(row, user) {
    const joined = Boolean(row.enrolled)
    const owns = Boolean(user && row.ownerId === user.id)
    const tags = typeof row.tags === 'string' ? JSON.parse(row.tags) : row.tags

    return {
        id: row.id,
        title: row.title,
        alias: row.alias,
        description: row.description,
        teacher: row.teacher || null,
        price: '0.00', // Open tabs with the previous frontend use this to select free enrollment.
        createdAt: row.createdAt,
        memberCount: Number(row.memberCount),
        tags: [...new Set(tags ?? [])],
        rating: row.rating == null ? null : Number(row.rating),
        ratingCount: Number(row.ratingCount || 0),
        active: row.active == null || Boolean(row.active),
        mine: owns || joined
    }
}

module.exports = function createClasses(pool, { requireUser, optionalUser }) {
    const router = Router()

    async function getClass(identifier, user) {
        if (!identifier || [...identifier].length > 20) fail(404, 'Không tìm thấy lớp học.')

        const [rows] = await pool.execute(
            `${classSelect}
             WHERE (c.Trang_Thai = 1 OR ? = 1) AND (c.Ma_Lop = ? OR c.Bi_Danh = ?)
             ORDER BY c.Ma_Lop = ? DESC
             LIMIT 1`,
            [user?.id ?? null, Number(user?.role === 'admin'), identifier, identifier, identifier]
        )
        if (!rows[0]) fail(404, 'Không tìm thấy lớp học.')
        return rows[0]
    }

    async function requireClassMember(req, res, next) {
        const room = await getClass(req.params.id, req.user)
        if (!room.active) fail(409, 'Lớp học đã bị khóa.')
        if (!(room.ownerId === req.user.id || room.enrolled)) {
            fail(403, 'Bạn cần tham gia lớp để đăng bài hoặc bình luận.')
        }
        req.room = room
        next()
    }

    router.get('/admin/class-teachers', requireUser, async (req, res) => {
        if (req.user.role !== 'admin') fail(403, 'Bạn cần có quyền quản trị.')
        const [teachers] = await pool.execute(
            `SELECT Ma_ND AS id, CONCAT_WS(' ', NULLIF(Ho_Lot, ''), Ten) AS name, Email AS email
             FROM NguoiDung
             WHERE Ma_Loai = '02' AND Trang_Thai = 1
             ORDER BY Ten, Ho_Lot, Ma_ND`
        )
        res.json({ teachers })
    })

    router.get('/classes', optionalUser, async (req, res) => {
        const mine = req.query.mine === '1'
        if (mine && !req.user) fail(401, 'Bạn cần đăng nhập để xem lớp của mình.')
        const query = cleanText(req.query.q, 'Từ khóa', 100, true) || ''
        const tag = cleanText(req.query.tag, 'Chủ đề', 30, true)
        const recommend = req.query.recommend === '1' && !mine
        const onlyOwned = mine && req.user.role !== 'student'
        const onlyJoined = mine && !onlyOwned
        const order = recommend
            ? `(SELECT COUNT(DISTINCT current_tag.Ten_Tag)
                 FROM LopThuocTag target JOIN Tag current_tag ON current_tag.Ma_Tag = target.Ma_Tag
                 WHERE target.Ma_Lop = c.Ma_Lop AND EXISTS (
                     SELECT 1 FROM HocSinhThuocLop joined
                     JOIN LopThuocTag previous ON previous.Ma_Lop = joined.Ma_Lop
                     JOIN Tag previous_tag ON previous_tag.Ma_Tag = previous.Ma_Tag
                     WHERE joined.Ma_ND = ? AND previous_tag.Ten_Tag = current_tag.Ten_Tag
                 )) DESC, memberCount DESC,`
            : ''
        const values = [req.user?.id ?? null, query, query, query, query, tag, tag,
            Number(onlyOwned), req.user?.id ?? null, Number(onlyJoined)]
        if (recommend) values.push(req.user?.id ?? null)

        const [rows] = await pool.execute(
            `${classSelect}
             WHERE c.Trang_Thai = 1
                 AND (LOCATE(?, c.Ten_Lop) > 0 OR LOCATE(?, COALESCE(c.Mo_Ta, '')) > 0
                      OR LOCATE(?, COALESCE(c.Bi_Danh, '')) > 0
                      OR LOCATE(?, CONCAT_WS(' ', teacher.Ho_Lot, teacher.Ten)) > 0)
                 AND (? IS NULL OR EXISTS (
                     SELECT 1 FROM LopThuocTag class_tag JOIN Tag t ON t.Ma_Tag = class_tag.Ma_Tag
                     WHERE class_tag.Ma_Lop = c.Ma_Lop AND t.Ten_Tag = ?
                 ))
                 AND (? = 0 OR c.Ma_ND = ?)
                 AND (? = 0 OR membership.Ma_ND IS NOT NULL)
             ORDER BY ${order} c.Ngay_Tao DESC, c.Ma_Lop ASC`,
            values
        )
        res.json({ classes: rows.map(row => formatClass(row, req.user)) })
    })

    router.get('/classes/:id', optionalUser, async (req, res) => {
        const room = await getClass(req.params.id, req.user)
        const owns = Boolean(req.user && req.user.id === room.ownerId)
        const joined = Boolean(room.enrolled)
        const canManage = owns || req.user?.role === 'admin'
        const roomInfo = { ...formatClass(room, req.user), owns, joined }

        if (req.user && room.active) {
            try {
                await pool.execute(
                    'INSERT INTO LichSuTruyCap (Thoi_Gian, Ma_ND, Ma_Lop) VALUES (UTC_TIMESTAMP(6), ?, ?)',
                    [req.user.id, room.id]
                )
            } catch (error) {
                if (error.code !== 'ER_DUP_ENTRY') throw error
            }
        }

        if (!(canManage || joined)) {
            return res.json({ class: roomInfo, posts: [] })
        }

        const [posts] = await pool.execute(
            `SELECT p.Ma_Bai AS id, p.Noi_Dung AS body, p.Thoi_Gian AS createdAt,
                    p.Ma_ND AS authorId, p.Trang_Thai AS active, p.Dinh_Kem AS attachmentData,
                    pin.Ma_Bai IS NOT NULL AS pinned, reacted.Ma_Bai IS NOT NULL AS reacted,
                    (SELECT COUNT(*) FROM CamXuc WHERE Ma_Bai = p.Ma_Bai) AS reactionCount,
                    CONCAT_WS(' ', NULLIF(author.Ho_Lot, ''), author.Ten) AS author
             FROM BaiDang p
             LEFT JOIN NguoiDung author ON author.Ma_ND = p.Ma_ND
             LEFT JOIN Ghim pin ON pin.Ma_Bai = p.Ma_Bai
             LEFT JOIN CamXuc reacted ON reacted.Ma_Bai = p.Ma_Bai AND reacted.Ma_ND = ?
             WHERE p.Ma_Lop = ? AND (p.Trang_Thai = 1 OR ? = 1 OR p.Ma_ND = ?)
             ORDER BY pin.Thoi_Gian DESC, p.Thoi_Gian DESC, p.Ma_Bai DESC`,
            [req.user.id, room.id, Number(canManage), req.user.id]
        )
        const [comments] = await pool.execute(
            `SELECT b.Ma_Bai AS postId, b.Noi_Dung AS body, b.Thoi_Gian AS createdAt,
                    b.Ma_ND AS authorId, b.Dinh_Kem AS attachmentData,
                    DATE_FORMAT(b.Thoi_Gian, '%Y-%m-%d %H:%i:%s.%f') AS stamp,
                    CONCAT_WS(' ', NULLIF(author.Ho_Lot, ''), author.Ten) AS author
             FROM BinhLuan b
             JOIN BaiDang p ON p.Ma_Bai = b.Ma_Bai
             JOIN NguoiDung author ON author.Ma_ND = b.Ma_ND
             WHERE p.Ma_Lop = ? AND (p.Trang_Thai = 1 OR ? = 1 OR p.Ma_ND = ?)
             ORDER BY b.Thoi_Gian ASC, b.Ma_ND ASC`,
            [room.id, Number(canManage), req.user.id]
        )

        const commentsByPost = new Map()
        for (const { postId, attachmentData, ...comment } of comments) {
            if (!commentsByPost.has(postId)) commentsByPost.set(postId, [])
            commentsByPost.get(postId).push({
                ...comment, attachments: readAttachments(attachmentData),
                canDelete: canManage || comment.authorId === req.user.id
            })
        }
        res.json({
            class: roomInfo,
            posts: posts.map(({ authorId, attachmentData, ...post }) => ({
                ...post,
                attachments: readAttachments(attachmentData),
                active: post.active == null || Boolean(post.active),
                pinned: Boolean(post.pinned),
                reacted: Boolean(post.reacted),
                reactionCount: Number(post.reactionCount || 0),
                canEdit: canManage || authorId === req.user.id,
                canModerate: canManage,
                comments: commentsByPost.get(post.id) ?? []
            }))
        })
    })

    router.post('/classes', requireUser, async (req, res) => {
        if (!['teacher', 'admin'].includes(req.user.role)) {
            fail(403, 'Chỉ giáo viên và quản trị viên được tạo lớp.')
        }

        const title = cleanText(req.body?.title, 'Tên lớp', 40)
        const description = cleanText(req.body?.description, 'Mô tả', 300, true)
        const { alias, tags } = classMetadata(req.body)
        const teacherId = cleanText(req.body?.teacherId, 'Giáo viên', 7, true)
        if (teacherId && req.user.role !== 'admin') fail(403, 'Chỉ quản trị viên được phân công giáo viên.')
        const id = randomBytes(6).toString('hex').slice(0, 11)
        const save = async (connection) => {
            const ownerRoleCode = teacherId || req.user.role === 'teacher' ? '02' : '01'
            const [[owner]] = await connection.execute(
                'SELECT Ma_ND AS id FROM NguoiDung WHERE Ma_ND = ? AND Ma_Loai = ? AND Trang_Thai = 1 FOR SHARE',
                [teacherId ?? req.user.id, ownerRoleCode]
            )
            if (!owner) {
                if (teacherId) fail(400, 'Hãy chọn một giáo viên đang hoạt động.')
                fail(403, 'Tài khoản không còn quyền tạo lớp.')
            }
            await connection.execute(
                `INSERT INTO LopHoc (Ma_Lop, Ma_ND, Ngay_Tao, Ten_Lop, Gia_Tien, Mo_Ta, Trang_Thai, Bi_Danh)
                 VALUES (?, ?, UTC_TIMESTAMP(6), ?, 0, ?, 1, ?)`,
                [id, owner.id, title, description, alias ?? null]
            )
            if (tags?.length) await saveTags(connection, id, tags)
        }
        try {
            await inTransaction(pool, save)
        } catch (error) {
            if (error.code === 'ER_DUP_ENTRY') fail(409, 'Đường dẫn lớp hoặc chủ đề đã tồn tại. Vui lòng thử lại.')
            throw error
        }
        res.status(201).json({ class: { id } })
    })

    router.patch('/classes/:id', requireUser, async (req, res) => {
        const room = await getClass(req.params.id, req.user)
        const isAdmin = req.user.role === 'admin'
        if (!isAdmin && room.ownerId !== req.user.id) fail(403, 'Bạn không có quyền sửa lớp.')

        const updatesTitle = Object.hasOwn(req.body ?? {}, 'title')
        const updatesDescription = Object.hasOwn(req.body ?? {}, 'description')
        const { alias, tags } = classMetadata(req.body ?? {})
        if (!updatesTitle && !updatesDescription && alias === undefined && !tags) {
            fail(400, 'Vui lòng nhập thông tin cần sửa.')
        }

        const title = updatesTitle ? cleanText(req.body.title, 'Tên lớp', 40) : null
        const description = updatesDescription ? cleanText(req.body.description, 'Mô tả', 300, true) : null
        const save = async (connection) => {
            const [result] = await connection.execute(
                `UPDATE LopHoc
                 SET Ten_Lop = COALESCE(?, Ten_Lop),
                     Mo_Ta = CASE WHEN ? THEN ? ELSE Mo_Ta END,
                     Bi_Danh = CASE WHEN ? THEN ? ELSE Bi_Danh END
                 WHERE Ma_Lop = ? AND (? = 1 OR (Trang_Thai = 1 AND Ma_ND = ?))`,
                [title, Number(updatesDescription), description, Number(alias !== undefined), alias ?? null,
                    room.id, Number(isAdmin), req.user.id]
            )
            if (!result.affectedRows) fail(409, 'Lớp đã thay đổi. Vui lòng tải lại trang.')
            if (tags) await saveTags(connection, room.id, tags)
        }
        try {
            if (tags) await inTransaction(pool, save)
            else await save(pool)
        } catch (error) {
            if (error.code === 'ER_DUP_ENTRY') fail(409, 'Đường dẫn lớp hoặc chủ đề đã tồn tại. Vui lòng thử lại.')
            throw error
        }
        res.json({ class: { id: room.id } })
    })

    router.post('/classes/:id/join', requireUser, async (req, res) => {
        if (req.user.role !== 'student') fail(403, 'Chỉ tài khoản học sinh được tham gia lớp.')

        const room = await getClass(req.params.id, req.user)
        if (room.enrolled) return res.json({ joined: true })
        try {
            const [result] = await pool.execute(
                `INSERT INTO HocSinhThuocLop (Ma_ND, Ma_Lop, Ngay_Tham_Gia)
                 SELECT student.Ma_ND, c.Ma_Lop, UTC_TIMESTAMP(6)
                 FROM LopHoc c
                 JOIN NguoiDung student ON student.Ma_ND = ? AND student.Ma_Loai = '03' AND student.Trang_Thai = 1
                 WHERE c.Ma_Lop = ? AND c.Trang_Thai = 1`,
                [req.user.id, room.id]
            )
            if (!result.affectedRows) fail(409, 'Lớp đã thay đổi. Vui lòng tải lại trang.')
        } catch (error) {
            if (error.code !== 'ER_DUP_ENTRY') throw error
        }
        res.json({ joined: true })
    })

    router.post('/classes/:id/leave', requireUser, async (req, res) => {
        if (req.user.role !== 'student') fail(403, 'Chỉ tài khoản học sinh được rời lớp.')

        const room = await getClass(req.params.id, req.user)
        await pool.execute(
            'DELETE FROM HocSinhThuocLop WHERE Ma_ND = ? AND Ma_Lop = ?',
            [req.user.id, room.id]
        )
        res.json({ joined: false })
    })

    router.post('/classes/:id/posts', requireUser, requireClassMember, async (req, res) => {
        const attachments = parseAttachments(req.body?.attachments, fail)
        const body = cleanText(req.body?.body, 'Nội dung bài đăng', 500, attachments.length > 0)
        const id = randomBytes(8).toString('hex').slice(0, 15)
        await persistAttachments(attachments, async (files) => {
            const [result] = await pool.execute(
                `INSERT INTO BaiDang (Ma_Bai, Ma_Lop, Ma_ND, Thoi_Gian, Noi_Dung, Dinh_Kem, Trang_Thai)
                 SELECT ?, c.Ma_Lop, ?, UTC_TIMESTAMP(6), ?, ?, 1
                 FROM LopHoc c WHERE c.Ma_Lop = ? AND c.Trang_Thai = 1 AND ${canWriteFeed}`,
                [id, req.user.id, body, files, req.room.id, req.user.id, req.user.id]
            )
            if (!result.affectedRows) fail(403, 'Bạn không còn quyền đăng bài trong lớp.')
        })
        res.status(201).json({ post: { id } })
    })

    router.post('/classes/:id/posts/:postId/comments', requireUser, requireClassMember, async (req, res) => {
        const attachments = parseAttachments(req.body?.attachments, fail)
        const body = cleanText(req.body?.body, 'Nội dung bình luận', 500, attachments.length > 0)
        await persistAttachments(attachments, async (files) => {
            const [result] = await pool.execute(
                `INSERT INTO BinhLuan (Ma_Bai, Ma_ND, Thoi_Gian, Noi_Dung, Dinh_Kem)
                 SELECT p.Ma_Bai, ?, UTC_TIMESTAMP(6), ?, ?
                 FROM BaiDang p JOIN LopHoc c ON c.Ma_Lop = p.Ma_Lop
                 WHERE p.Ma_Bai = ? AND c.Ma_Lop = ? AND p.Trang_Thai = 1
                     AND c.Trang_Thai = 1 AND ${canWriteFeed}`,
                [req.user.id, body, files, req.params.postId, req.room.id, req.user.id, req.user.id]
            )
            if (!result.affectedRows) fail(404, 'Không tìm thấy bài đăng trong lớp.')
        })
        res.status(201).json({ comment: { body } })
    })

    registerClassTools(router, pool, {
        requireUser, getClass, inTransaction, cleanText, fail
    })
    return router
}
