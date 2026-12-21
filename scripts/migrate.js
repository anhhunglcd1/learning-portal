const fs = require('node:fs/promises');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
const pool = require('../db');
const transact = require('../lib/transaction');

async function moveClassVideos() {
    const [classes] = await pool.query('SELECT DISTINCT Ma_Lop AS classId FROM ClassVideo ORDER BY Ma_Lop');
    for (const { classId } of classes) {
        await transact(pool, async (connection) => {
            const [[room]] = await connection.execute('SELECT Ma_Lop FROM LopHoc WHERE Ma_Lop = ? FOR UPDATE', [classId]);
            if (!room) return;
            const [videos] = await connection.execute('SELECT Id FROM ClassVideo WHERE Ma_Lop = ? FOR UPDATE', [classId]);
            if (!videos.length) return;

            const chapterId = randomBytes(8).toString('hex');
            await connection.execute(
                'INSERT INTO ClassChapter (Id, Ma_Lop, Title, CreatedAt) VALUES (?, ?, ?, UTC_TIMESTAMP(6))',
                [chapterId, classId, 'Video bài học']
            );
            const [copied] = await connection.execute(`
                INSERT INTO ChapterMaterial (Id, ChapterId, Title, MaterialType, YouTubeId, CreatedAt)
                SELECT Id, ?, Title, 'video', YouTubeId, CreatedAt
                FROM ClassVideo
                WHERE Ma_Lop = ?
            `, [chapterId, classId]);
            const [removed] = await connection.execute(`
                DELETE legacy FROM ClassVideo legacy
                JOIN ChapterMaterial material ON material.Id = legacy.Id AND material.ChapterId = ?
                WHERE legacy.Ma_Lop = ?
            `, [chapterId, classId]);
            if (copied.affectedRows !== videos.length || removed.affectedRows !== videos.length) {
                throw new Error('Số video đã chuyển không khớp.');
            }
        });
    }
}

async function migrate() {
    try {
        const sql = await fs.readFile(path.join(__dirname, '..', 'sql', 'extensions.sql'), 'utf8');
        for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
            await pool.query(statement);
        }
        await moveClassVideos();
        console.log('Đã cập nhật các bảng bổ sung.');
    } catch (error) {
        console.error('Không thể cập nhật cơ sở dữ liệu:', error.code ?? error.name);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}

migrate();
