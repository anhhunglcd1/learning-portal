const fs = require('node:fs/promises');
const path = require('node:path');
const pool = require('../db');

async function migrate() {
    try {
        const sql = await fs.readFile(path.join(__dirname, '..', 'sql', 'extensions.sql'), 'utf8');
        for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
            await pool.query(statement);
        }
        console.log('Đã cập nhật các bảng bổ sung.');
    } catch (error) {
        console.error('Không thể cập nhật cơ sở dữ liệu:', error.code ?? error.name);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}

migrate();
