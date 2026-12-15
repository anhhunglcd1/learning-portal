const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');

require('dotenv').config({ path: path.join(__dirname, '.env'), quiet: true });

const caFile = process.env.DB_SSL_CA_FILE;

module.exports = mysql.createPool({
    host: process.env.DB_HOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME || 'dayhoctructuyen',
    charset: 'utf8mb4',
    timezone: 'Z',
    ssl: caFile ? {
        ca: fs.readFileSync(path.resolve(__dirname, caFile), 'utf8'),
        rejectUnauthorized: true
    } : undefined,
    connectionLimit: 10,
    connectTimeout: 5000
});
