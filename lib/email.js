const nodemailer = require('nodemailer');

module.exports = function createEmailSender() {
    const { RESEND_API_KEY: resendApiKey, RESEND_FROM: resendFrom, SMTP_FROM: smtpFrom } = process.env;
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
