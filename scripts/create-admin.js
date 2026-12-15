'use strict';

const pool = require('../db');
const { insertUser, validateAccount } = require('../routes/auth');

async function createAdmin() {
    try {
        const account = validateAccount({
            firstName: process.env.ADMIN_FIRST_NAME ?? 'Quản trị',
            lastName: process.env.ADMIN_LAST_NAME ?? 'Hệ thống',
            email: process.env.ADMIN_EMAIL,
            password: process.env.ADMIN_PASSWORD,
        });
        const user = await insertUser(pool, account, { role: 'admin', active: true });
        console.info(`Đã tạo tài khoản quản trị ${user.email}.`);
    } catch (error) {
        console.error(error.status ? error.message : `Không tạo được tài khoản quản trị (${error.code ?? 'DB_ERROR'}).`);
        process.exitCode = 1;
    } finally {
        await pool.end();
    }
}

createAdmin().catch(() => {
    console.error('Không đóng được kết nối cơ sở dữ liệu.');
    process.exitCode = 1;
});
