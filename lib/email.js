const { createHmac } = require('node:crypto');
const nodemailer = require('nodemailer');

function webhookError(code) {
    return Object.assign(new Error('Apps Script could not send the email.'), { code });
}

function createWebhookSender(url, secret) {
    const configured = /^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url)
        && /^[a-f\d]{64}$/i.test(secret);

    return async ({ to, subject, text }) => {
        if (!configured) throw webhookError('MAIL_WEBHOOK_CONFIG');

        const timestamp = String(Math.floor(Date.now() / 1000));
        const payload = JSON.stringify({ to, subject, text });
        const signature = createHmac('sha256', secret).update(timestamp + '.' + payload).digest('base64url');
        const signal = AbortSignal.timeout(15_000);

        try {
            let response = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ timestamp, payload, signature }),
                redirect: 'manual',
                signal
            });
            if (response.status === 302 || response.status === 303) {
                // ContentService serves its one-time response on a separate Google host.
                const target = URL.parse(response.headers.get('location') || '');
                await response.body?.cancel();
                if (target?.origin !== 'https://script.googleusercontent.com' || target.username || target.password) {
                    throw webhookError('MAIL_WEBHOOK_REDIRECT');
                }
                response = await fetch(target, { method: 'GET', redirect: 'error', signal });
            }
            if (!response.ok) {
                await response.body?.cancel();
                throw webhookError(`MAIL_WEBHOOK_HTTP_${response.status}`);
            }
            const result = await response.json().catch(() => null);
            if (result?.ok !== true) throw webhookError('MAIL_WEBHOOK_REJECTED');
        } catch (error) {
            if (signal.aborted) throw webhookError('MAIL_WEBHOOK_TIMEOUT');
            if (typeof error.code === 'string' && error.code.startsWith('MAIL_WEBHOOK_')) throw error;
            throw webhookError('MAIL_WEBHOOK_NETWORK');
        }
    };
}

module.exports = function createEmailSender() {
    const { RESEND_API_KEY: resendApiKey, RESEND_FROM: resendFrom, SMTP_FROM: smtpFrom } = process.env;
    const webhookUrl = process.env.MAIL_WEBHOOK_URL?.trim();
    const webhookSecret = process.env.MAIL_WEBHOOK_SECRET?.trim();
    if (webhookUrl && webhookSecret) return createWebhookSender(webhookUrl, webhookSecret);
    if (resendApiKey && resendFrom) {
        return async (message) => {
            const response = await fetch('https://api.resend.com/emails', {
                method: 'POST',
                headers: { Authorization: 'Bearer ' + resendApiKey, 'Content-Type': 'application/json' },
                body: JSON.stringify({ from: resendFrom, ...message }),
                redirect: 'error',
                signal: AbortSignal.timeout(10_000)
            });
            if (response.status === 403) {
                const details = await response.json().catch(() => null);
                if (/only send testing emails to your own/i.test(details?.message || '')) {
                    throw Object.assign(new Error('Resend test recipient restriction.'), { code: 'RESEND_TEST_RECIPIENT' });
                }
            } else {
                await response.body?.cancel();
            }
            if (!response.ok) {
                throw Object.assign(new Error('Resend rejected the email.'), { code: `RESEND_HTTP_${response.status}` });
            }
        };
    }
    if (!process.env.SMTP_HOST || !smtpFrom) return null;
    const port = Number(process.env.SMTP_PORT || 587);
    const secure = port === 465 || process.env.SMTP_SECURE === 'true';
    const smtp = nodemailer.createTransport({
        host: process.env.SMTP_HOST, port, secure,
        requireTLS: !secure && process.env.SMTP_REQUIRE_TLS !== 'false',
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD } : undefined,
        connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10000
    });
    return (message) => smtp.sendMail({ from: smtpFrom, ...message });
};
