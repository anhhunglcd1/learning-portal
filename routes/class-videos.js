const { randomBytes } = require('node:crypto')

const youtubeHosts = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com'])
const embedHosts = new Set(['youtube-nocookie.com', 'www.youtube-nocookie.com'])
const youtubeIdPattern = /^[a-zA-Z0-9_-]{11}$/

function parseYouTubeId(value) {
    const url = URL.parse(value)
    if (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.port) return null

    let id
    if (url.hostname === 'youtu.be') {
        id = url.pathname.match(/^\/([^/]+)\/?$/)?.[1]
    } else if (youtubeHosts.has(url.hostname)) {
        id = url.pathname === '/watch'
            ? url.searchParams.get('v')
            : url.pathname.match(/^\/(?:shorts|live|embed)\/([^/]+)\/?$/)?.[1]
    } else if (embedHosts.has(url.hostname)) {
        id = url.pathname.match(/^\/embed\/([^/]+)\/?$/)?.[1]
    }
    return youtubeIdPattern.test(id ?? '') ? id : null
}

module.exports = function registerClassVideos(router, pool, { requireUser, requireAdmin, getClass, cleanText, fail }) {
    async function getActiveClass(req) {
        const room = await getClass(req.params.id, req.user)
        if (!room.active) fail(409, 'Lớp học đã bị khóa.')
        return room
    }

    router.get('/classes/:id/videos', requireUser, async (req, res) => {
        const room = await getActiveClass(req)
        const isAdmin = req.user.role === 'admin'
        if (!isAdmin && room.ownerId !== req.user.id && !room.enrolled) {
            fail(403, 'Bạn cần tham gia lớp để xem video bài học.')
        }
        const [videos] = await pool.execute(
            `SELECT v.Id AS id, v.Title AS title, v.YouTubeId AS youtubeId, v.CreatedAt AS createdAt
             FROM ClassVideo v JOIN LopHoc c ON c.Ma_Lop = v.Ma_Lop
             WHERE c.Ma_Lop = ? AND c.Trang_Thai = 1
                 AND (? = 1 OR c.Ma_ND = ? OR EXISTS (
                     SELECT 1 FROM HocSinhThuocLop m WHERE m.Ma_Lop = c.Ma_Lop AND m.Ma_ND = ?
                 ))
             ORDER BY v.CreatedAt DESC, v.Id DESC`,
            [room.id, Number(isAdmin), req.user.id, req.user.id]
        )
        res.json({ videos })
    })

    router.post('/classes/:id/videos', requireUser, requireAdmin, async (req, res) => {
        const room = await getActiveClass(req)
        const title = cleanText(req.body?.title, 'Tiêu đề video', 120)
        const youtubeId = parseYouTubeId(cleanText(req.body?.url, 'Liên kết YouTube', 2048))
        if (!youtubeId) fail(400, 'Nhập liên kết video YouTube hợp lệ.')
        const id = randomBytes(8).toString('hex')
        try {
            const [result] = await pool.execute(
                `INSERT INTO ClassVideo (Id, Ma_Lop, Title, YouTubeId, CreatedAt)
                 SELECT ?, Ma_Lop, ?, ?, UTC_TIMESTAMP(6) FROM LopHoc
                 WHERE Ma_Lop = ? AND Trang_Thai = 1`,
                [id, title, youtubeId, room.id]
            )
            if (!result.affectedRows) fail(409, 'Lớp học đã thay đổi. Vui lòng tải lại trang.')
        } catch (error) {
            if (error.code === 'ER_DUP_ENTRY') fail(409, 'Video này đã có trong lớp.')
            throw error
        }
        res.status(201).json({ video: { id, title, youtubeId } })
    })

    router.delete('/classes/:id/videos/:videoId', requireUser, requireAdmin, async (req, res) => {
        const room = await getActiveClass(req)
        const id = req.params.videoId
        if (!/^[a-f0-9]{16}$/.test(id)) fail(404, 'Không tìm thấy video trong lớp.')
        const [result] = await pool.execute(
            `DELETE v FROM ClassVideo v JOIN LopHoc c ON c.Ma_Lop = v.Ma_Lop
             WHERE v.Id = ? AND c.Ma_Lop = ? AND c.Trang_Thai = 1`,
            [id, room.id]
        )
        if (!result.affectedRows) fail(404, 'Không tìm thấy video trong lớp.')
        res.json({ deleted: true })
    })
}

module.exports.parseYouTubeId = parseYouTubeId
