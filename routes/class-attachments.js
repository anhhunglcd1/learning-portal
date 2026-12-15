const { randomBytes } = require('node:crypto')
const fs = require('node:fs/promises')
const path = require('node:path')

const maxBytes = 4 * 1024 * 1024
const token = /^[a-f0-9]{24}$/
const types = new Set(['pdf', 'png', 'jpg'])

function storageDirectory() {
    return path.resolve(process.env.CLASS_ATTACHMENT_DIR || path.join(__dirname, '..', 'data', 'class-attachments'))
}

function fileType(bytes) {
    if (bytes.subarray(0, 5).toString() === '%PDF-') return 'pdf'
    if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png'
    if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return 'jpg'
    return null
}

function displayName(value, type) {
    if (typeof value !== 'string') return 'tep-dinh-kem.' + type
    const base = value.split(/[/\\]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim()
    const stem = [...base.replace(/\.[a-z0-9]+$/i, '')].slice(0, 85).join('')
    return (stem || 'tep-dinh-kem') + '.' + type
}

function parseAttachments(input, fail) {
    if (input == null) return []
    if (!Array.isArray(input) || input.length > 3) fail(400, 'Chọn tối đa ba tệp đính kèm.')

    let total = 0
    return input.map(file => {
        const encoded = file?.content
        if (typeof encoded !== 'string' || encoded.length > Math.ceil(maxBytes / 3) * 4 || encoded.length % 4
            || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) {
            fail(400, 'Dữ liệu tệp đính kèm chưa hợp lệ.')
        }
        const bytes = Buffer.from(encoded, 'base64')
        total += bytes.length
        if (total > maxBytes) fail(413, 'Tổng dung lượng tệp tối đa 4 MiB.')
        const type = fileType(bytes)
        if (!type) fail(400, 'Tệp đính kèm phải là PDF, PNG hoặc JPEG.')
        return {
            bytes,
            meta: { id: randomBytes(12).toString('hex'), name: displayName(file.name, type), type }
        }
    })
}

function readAttachments(value) {
    if (!value) return []
    try {
        const files = typeof value === 'string' ? JSON.parse(value) : value
        return Array.isArray(files)
            ? files.filter(file => token.test(file?.id) && types.has(file.type) && typeof file.name === 'string')
            : []
    } catch {
        return []
    }
}

async function removeAttachments(files) {
    const directory = storageDirectory()
    const results = await Promise.allSettled(files.map(file => fs.unlink(path.join(directory, file.id))))
    for (const result of results) {
        if (result.status === 'rejected' && result.reason.code !== 'ENOENT') {
            console.error('Tệp đính kèm:', result.reason.code || 'DELETE_FAILED')
        }
    }
}

async function persistAttachments(files, save) {
    if (!files.length) return save(null)
    const directory = storageDirectory()
    const written = []
    await fs.mkdir(directory, { recursive: true, mode: 0o700 })
    try {
        for (const { bytes, meta } of files) {
            const file = await fs.open(path.join(directory, meta.id), 'wx', 0o600)
            written.push(meta)
            try {
                await file.writeFile(bytes)
            } finally {
                await file.close()
            }
        }
        return await save(JSON.stringify(written))
    } catch (error) {
        await removeAttachments(written)
        throw error
    }
}

function sendAttachment(res, next, files, id, fail) {
    const file = readAttachments(files).find(item => item.id === id)
    if (!file) fail(404, 'Không tìm thấy tệp đính kèm.')
    res.set('Cache-Control', 'private, no-store')
    res.download(path.join(storageDirectory(), file.id), displayName(file.name, file.type), (error) => {
        if (error) next(error.status === 404 || error.code === 'ENOENT'
            ? Object.assign(new Error('Không tìm thấy tệp đính kèm.'), { status: 404 }) : error)
    })
}

module.exports = { parseAttachments, readAttachments, persistAttachments, removeAttachments, sendAttachment }
