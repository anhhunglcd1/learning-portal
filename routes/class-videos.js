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

module.exports = function registerClassVideos(router, pool, { requireUser, getClass, fail }) {
    router.get('/classes/:id/videos', requireUser, async (req, res) => {
        const room = await getClass(req.params.id, req.user)
        if (!room.active) fail(409, 'Lớp học đã bị khóa.')
        const isAdmin = req.user.role === 'admin'
        if (!isAdmin && room.ownerId !== req.user.id && !room.enrolled) {
            fail(403, 'Bạn cần tham gia lớp để xem video bài học.')
        }
        const [videos] = await pool.execute(
            `SELECT v.Id AS id, v.Title AS title, v.YouTubeId AS youtubeId, v.CreatedAt AS createdAt
             FROM ChapterMaterial v
             JOIN ClassChapter ch ON ch.Id = v.ChapterId
             JOIN LopHoc c ON c.Ma_Lop = ch.Ma_Lop
             WHERE c.Ma_Lop = ? AND c.Trang_Thai = 1 AND v.MaterialType = 'video'
                 AND (? = 1 OR c.Ma_ND = ? OR EXISTS (
                     SELECT 1 FROM HocSinhThuocLop m WHERE m.Ma_Lop = c.Ma_Lop AND m.Ma_ND = ?
                 ))
             ORDER BY v.CreatedAt DESC, v.Id DESC`,
            [room.id, Number(isAdmin), req.user.id, req.user.id]
        )
        res.json({ videos })
    })
}

module.exports.parseYouTubeId = parseYouTubeId
