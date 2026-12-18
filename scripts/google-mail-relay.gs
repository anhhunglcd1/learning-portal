const MAIL_SUBJECTS = [
    'Mã xác nhận đăng ký Dạy Học Trực Tuyến',
    'Đặt lại mật khẩu Dạy Học Trực Tuyến'
];
const MAIL_REQUEST_WINDOW_SECONDS = 120;
const MAIL_ADDRESS = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAIL_ADDRESS_DELIMITERS = /[,;<>:"\x00-\x1f\x7f]/;

function doPost(event) {
    try {
        const contents = event?.postData?.contents;
        if (typeof contents !== 'string' || contents.length > 4096) return mailResponse(false);

        const secret = PropertiesService.getScriptProperties().getProperty('MAIL_WEBHOOK_SECRET');
        if (!/^[a-f0-9]{64}$/i.test(secret || '')) return mailResponse(false);

        const { timestamp, payload, signature } = JSON.parse(contents);
        const now = Math.floor(Date.now() / 1000);
        if (typeof timestamp !== 'string' || !/^\d{10}$/.test(timestamp)
            || Math.abs(now - Number(timestamp)) > MAIL_REQUEST_WINDOW_SECONDS
            || typeof payload !== 'string'
            || typeof signature !== 'string' || !/^[a-z0-9_-]{43}$/i.test(signature)) {
            return mailResponse(false);
        }

        const digest = Utilities.computeHmacSha256Signature(
            timestamp + '.' + payload, secret, Utilities.Charset.UTF_8
        );
        const expected = Utilities.base64EncodeWebSafe(digest).replace(/=+$/, '');
        let difference = 0;
        for (let position = 0; position < expected.length; position += 1) {
            difference |= expected.charCodeAt(position) ^ signature.charCodeAt(position);
        }
        if (difference !== 0) return mailResponse(false);

        const { to, subject, text } = JSON.parse(payload);
        if (typeof to !== 'string' || to.length > 254 || !MAIL_ADDRESS.test(to) || MAIL_ADDRESS_DELIMITERS.test(to)
            || !MAIL_SUBJECTS.includes(subject)
            || typeof text !== 'string' || text.length === 0 || text.length > 2000) {
            return mailResponse(false);
        }
        if (!reserveMailSignature(signature)) return mailResponse(false);

        MailApp.sendEmail({ to, subject, body: text, name: 'Dạy Học Trực Tuyến' });
        return mailResponse(true);
    } catch {
        return mailResponse(false);
    }
}

function reserveMailSignature(signature) {
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(1000)) return false;
    try {
        const cache = CacheService.getScriptCache();
        if (cache.get(signature)) return false;
        // A signature dated at the edge of the clock tolerance can remain valid for twice the window.
        cache.put(signature, '1', 2 * MAIL_REQUEST_WINDOW_SECONDS + 1);
        return true;
    } finally {
        lock.releaseLock();
    }
}

function mailResponse(ok) {
    return ContentService.createTextOutput(JSON.stringify({ ok }))
        .setMimeType(ContentService.MimeType.JSON);
}
