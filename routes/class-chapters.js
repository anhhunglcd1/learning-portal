const { randomBytes } = require('node:crypto')
const { parseAttachments } = require('./class-attachments')
const { parseYouTubeId } = require('./class-videos')

const idPattern = /^[a-f0-9]{16}$/
const chapterPath = '/classes/:id/chapters'
const materialPath = chapterPath + '/:chapterId/materials'
const readableClass = `c.Ma_Lop = ? AND c.Trang_Thai = 1 AND
    (? = 1 OR c.Ma_ND = ? OR EXISTS (
        SELECT 1 FROM HocSinhThuocLop enrollment WHERE enrollment.Ma_Lop = c.Ma_Lop AND enrollment.Ma_ND = ?
    ))`

function canManage(room, user) {
    return user.role === 'admin' || (user.role === 'teacher' && room.ownerId === user.id)
}

function readScope(room, user) {
    return [
        room.id,
        Number(user.role === 'admin'),
        user.role === 'teacher' ? user.id : null,
        user.role === 'student' ? user.id : null
    ]
}

function formatChapters(rows) {
    const chapters = new Map()
    for (const row of rows) {
        if (!row.chapterId) continue
        if (!chapters.has(row.chapterId)) {
            chapters.set(row.chapterId, { id: row.chapterId, title: row.chapterTitle, materials: [] })
        }
        if (row.materialId) {
            const material = { id: row.materialId, title: row.materialTitle, type: row.type }
            if (row.type === 'pdf') material.fileName = row.fileName
            else material.youtubeId = row.youtubeId
            chapters.get(row.chapterId).materials.push(material)
        }
    }
    return [...chapters.values()]
}

module.exports = function registerClassChapters(router, pool, { requireUser, getClass, inTransaction, cleanText, fail }) {
    async function getActiveClass(req) {
        const room = await getClass(req.params.id, req.user)
        if (!room.active) fail(409, 'Lớp học đã bị khóa.')
        return room
    }

    async function getReadableClass(req) {
        const room = await getActiveClass(req)
        if (!canManage(room, req.user) && !(req.user.role === 'student' && room.enrolled)) {
            fail(403, 'Bạn cần tham gia lớp để xem chương học.')
        }
        return room
    }

    async function manage(req, work) {
        const room = await getActiveClass(req)
        if (!canManage(room, req.user)) fail(403, 'Bạn không có quyền quản lý chương học.')
        return inTransaction(pool, async (connection) => {
            const [[current]] = await connection.execute(
                'SELECT Ma_ND AS ownerId, Trang_Thai AS active FROM LopHoc WHERE Ma_Lop = ? FOR UPDATE', [room.id]
            )
            if (!current) fail(404, 'Không tìm thấy lớp học.')
            if (!current.active) fail(409, 'Lớp học đã bị khóa.')
            if (!canManage(current, req.user)) fail(403, 'Bạn không có quyền quản lý chương học.')
            return work(connection, room.id)
        })
    }

    async function requireChapter(connection, classId, id) {
        if (!idPattern.test(id)) fail(404, 'Không tìm thấy chương học.')
        const [[chapter]] = await connection.execute(
            'SELECT Id FROM ClassChapter WHERE Id = ? AND Ma_Lop = ?', [id, classId]
        )
        if (!chapter) fail(404, 'Không tìm thấy chương học.')
    }

    router.get(chapterPath, requireUser, async (req, res) => {
        const room = await getReadableClass(req)
        const [rows] = await pool.execute(
            `SELECT ch.Id AS chapterId, ch.Title AS chapterTitle, m.Id AS materialId, m.Title AS materialTitle,
                    m.MaterialType AS type, m.YouTubeId AS youtubeId, m.FileName AS fileName
             FROM LopHoc c
             LEFT JOIN ClassChapter ch ON ch.Ma_Lop = c.Ma_Lop
             LEFT JOIN ChapterMaterial m ON m.ChapterId = ch.Id
             WHERE ${readableClass}
             ORDER BY ch.CreatedAt, ch.Id, m.CreatedAt, m.Id`,
            readScope(room, req.user)
        )
        if (!rows.length) fail(404, 'Không tìm thấy lớp học.')
        res.json({ chapters: formatChapters(rows) })
    })

    router.post(chapterPath, requireUser, async (req, res) => {
        const chapter = await manage(req, async (connection, classId) => {
            const id = randomBytes(8).toString('hex')
            const title = cleanText(req.body?.title, 'Tên chương', 120)
            await connection.execute(
                'INSERT INTO ClassChapter (Id, Ma_Lop, Title, CreatedAt) VALUES (?, ?, ?, UTC_TIMESTAMP(6))',
                [id, classId, title]
            )
            return { id, title, materials: [] }
        })
        res.status(201).json({ chapter })
    })

    router.patch(chapterPath + '/:chapterId', requireUser, async (req, res) => {
        const chapter = await manage(req, async (connection, classId) => {
            const id = req.params.chapterId
            await requireChapter(connection, classId, id)
            const title = cleanText(req.body?.title, 'Tên chương', 120)
            await connection.execute('UPDATE ClassChapter SET Title = ? WHERE Id = ?', [title, id])
            return { id, title }
        })
        res.json({ chapter })
    })

    router.delete(chapterPath + '/:chapterId', requireUser, async (req, res) => {
        await manage(req, async (connection, classId) => {
            const id = req.params.chapterId
            await requireChapter(connection, classId, id)
            await connection.execute('DELETE FROM ClassChapter WHERE Id = ?', [id])
        })
        res.json({ deleted: true })
    })

    router.post(materialPath, requireUser, async (req, res) => {
        const material = await manage(req, async (connection, classId) => {
            const chapterId = req.params.chapterId
            await requireChapter(connection, classId, chapterId)
            const id = randomBytes(8).toString('hex')
            const title = cleanText(req.body?.title, 'Tên tài liệu', 120)
            const type = req.body?.type
            let youtubeId = null
            let fileName = null
            let fileContent = null

            if (type === 'video') {
                youtubeId = parseYouTubeId(cleanText(req.body?.url, 'Liên kết YouTube', 2048))
                if (!youtubeId) fail(400, 'Nhập liên kết video YouTube hợp lệ.')
            } else if (type === 'pdf') {
                if (!req.body?.file) fail(400, 'Chọn tệp PDF.')
                const [file] = parseAttachments([req.body.file], fail)
                if (file.meta.type !== 'pdf') fail(400, 'Chỉ hỗ trợ tệp PDF.')
                fileName = file.meta.name
                fileContent = file.bytes
            } else {
                fail(400, 'Chọn tài liệu PDF hoặc video YouTube.')
            }

            try {
                await connection.execute(
                    `INSERT INTO ChapterMaterial
                        (Id, ChapterId, Title, MaterialType, YouTubeId, FileName, FileContent, CreatedAt)
                     VALUES (?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP(6))`,
                    [id, chapterId, title, type, youtubeId, fileName, fileContent]
                )
            } catch (error) {
                if (type === 'video' && error.code === 'ER_DUP_ENTRY') fail(409, 'Video này đã có trong chương.')
                throw error
            }
            return { id, title, type, ...(type === 'pdf' ? { fileName } : { youtubeId }) }
        })
        res.status(201).json({ material })
    })

    router.delete(materialPath + '/:materialId', requireUser, async (req, res) => {
        await manage(req, async (connection, classId) => {
            const { chapterId, materialId } = req.params
            await requireChapter(connection, classId, chapterId)
            if (!idPattern.test(materialId)) fail(404, 'Không tìm thấy tài liệu.')
            const [result] = await connection.execute(
                'DELETE FROM ChapterMaterial WHERE Id = ? AND ChapterId = ?', [materialId, chapterId]
            )
            if (!result.affectedRows) fail(404, 'Không tìm thấy tài liệu.')
        })
        res.json({ deleted: true })
    })

    router.get(materialPath + '/:materialId/file', requireUser, async (req, res) => {
        const room = await getReadableClass(req)
        const { chapterId, materialId } = req.params
        if (!idPattern.test(chapterId) || !idPattern.test(materialId)) fail(404, 'Không tìm thấy tệp PDF.')
        const [[file]] = await pool.execute(
            `SELECT m.FileName AS name, m.FileContent AS content
             FROM LopHoc c
             JOIN ClassChapter ch ON ch.Ma_Lop = c.Ma_Lop
             JOIN ChapterMaterial m ON m.ChapterId = ch.Id
             WHERE ${readableClass} AND ch.Id = ? AND m.Id = ? AND m.MaterialType = 'pdf'`,
            [...readScope(room, req.user), chapterId, materialId]
        )
        if (!file) fail(404, 'Không tìm thấy tệp PDF.')
        res.set('Cache-Control', 'private, no-store')
        res.attachment(file.name).type('application/pdf').send(file.content)
    })
}
