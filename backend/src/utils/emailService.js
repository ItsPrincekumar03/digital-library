'use strict';

const nodemailer = require('nodemailer');

let transporter = null;
let mockTransporter = null;
let isConfigured = false;

function isEmailServiceConfigured() {
    return !!(
        process.env.SMTP_HOST &&
        process.env.SMTP_PORT &&
        process.env.SMTP_USER &&
        process.env.SMTP_PASSWORD &&
        process.env.MAIL_FROM
    );
}

function setMockTransporter(mock) {
    mockTransporter = mock;
}

function getTransporter() {
    if (mockTransporter) return mockTransporter;
    if (transporter) return transporter;

    if (!isEmailServiceConfigured()) {
        return null;
    }

    transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT) || 587,
        secure: process.env.SMTP_SECURE === 'true',
        auth: {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASSWORD,
        },
    });

    isConfigured = true;
    return transporter;
}

async function verifyConnection() {
    const t = getTransporter();
    if (!t) {
        return { success: false, message: 'SMTP not configured.' };
    }
    try {
        await t.verify();
        return { success: true, message: 'SMTP connection verified.' };
    } catch (err) {
        return { success: false, message: 'SMTP verification failed: ' + err.message };
    }
}

async function sendVerificationEmail(recipientOrOptions, tokenArg, fullNameArg) {
    const t = getTransporter();
    if (!t) {
        const err = new Error('Email service is not configured. Set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD, and MAIL_FROM.');
        err.status = 503;
        err.expose = true;
        throw err;
    }

    let to;
    let token;
    let fullName;

    if (recipientOrOptions && typeof recipientOrOptions === 'object') {
        to = recipientOrOptions.to || recipientOrOptions.email;
        token = recipientOrOptions.token;
        fullName = recipientOrOptions.fullName || recipientOrOptions.full_name || '';
    } else {
        to = recipientOrOptions;
        token = tokenArg;
        fullName = fullNameArg || '';
    }

    if (!to || typeof to !== 'string') {
        const err = new Error('Recipient email address is required.');
        err.status = 400;
        throw err;
    }

    if (!token || typeof token !== 'string') {
        const err = new Error('Verification token is required.');
        err.status = 400;
        throw err;
    }

    const baseUrl = process.env.APP_BASE_URL || 'http://localhost:5000';
    const verifyUrl = baseUrl + '/login.html?verifyToken=' + encodeURIComponent(token);

    const greeting = fullName ? 'Hello ' + fullName + ',\n\n' : '';
    const greetingHtml = fullName ? 'Hello ' + fullName + ',<br><br>' : '';

    const mailOptions = {
        from: process.env.MAIL_FROM,
        to: to.trim(),
        subject: 'Verify your Digital Library Gmail address',
        text: greeting + 'Please verify your Gmail address by clicking the following link:\n' + verifyUrl + '\n\nThis link expires in 24 hours.\n\nIf you did not create an account, please ignore this email.',
        html: '<p>' + greetingHtml + 'Please verify your Gmail address by clicking the following link:</p><p><a href="' + verifyUrl + '">Verify Email</a></p><p>This link expires in 24 hours.</p><p>If you did not create an account, please ignore this email.</p>',
    };

    try {
        const info = await t.sendMail(mailOptions);
        console.log('[EMAIL SERVICE] Verification email accepted by SMTP:', {
            recipientDomain: to.includes('@') ? to.split('@')[1] : 'unknown',
            messageId: info.messageId || null,
            acceptedCount: info.accepted ? info.accepted.length : 0,
            smtpResponse: info.response ? String(info.response).substring(0, 30) : null,
        });
        return info;
    } catch (err) {
        console.error('[EMAIL SERVICE] Verification email dispatch failure:', {
            recipientDomain: to.includes('@') ? to.split('@')[1] : 'unknown',
            errorMessage: err.message,
            errorCode: err.code || null,
        });
        throw err;
    }
}

module.exports = {
    isEmailServiceConfigured,
    getTransporter,
    verifyConnection,
    sendVerificationEmail,
    setMockTransporter,
};
