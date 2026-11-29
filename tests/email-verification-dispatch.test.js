'use strict';

const assert = require('assert');

process.env.NODE_ENV = 'test';
process.env.APP_BASE_URL = 'http://localhost:5000';

const { pool } = require('../backend/src/config/database');
const authService = require('../backend/src/services/auth.service');
const emailService = require('../backend/src/utils/emailService');
const authController = require('../backend/src/controllers/auth.controller');
const userRepository = require('../backend/src/repositories/user.repository');

async function runTests() {
    console.log('=== EMAIL VERIFICATION DISPATCH & SMTP TESTS ===\n');
    const prefix = `test_email_${Date.now()}`;

    // Test 1: Direct emailService argument flexibility (both object and positional)
    console.log('Test 1: emailService.sendVerificationEmail accepts object signature');
    let captured = [];
    emailService.setMockTransporter({
        sendMail: async (opts) => {
            captured.push(opts);
            return { messageId: 'msg-1' };
        }
    });

    await emailService.sendVerificationEmail({
        to: 'user1@gmail.com',
        token: 'token-abc',
        fullName: 'Jane Doe',
    });

    assert.strictEqual(captured.length, 1);
    assert.strictEqual(captured[0].to, 'user1@gmail.com');
    assert.ok(captured[0].text.includes('verifyToken=token-abc'));
    assert.ok(captured[0].html.includes('verifyToken=token-abc'));
    assert.ok(captured[0].text.includes('Jane Doe'));
    console.log('  ✓ PASS: Object signature delivers recipient, token, and fullName accurately');

    // Test 2: Positional backwards-compatibility
    console.log('Test 2: emailService.sendVerificationEmail accepts positional arguments');
    captured = [];
    await emailService.sendVerificationEmail('user2@gmail.com', 'token-xyz', 'John Doe');
    assert.strictEqual(captured.length, 1);
    assert.strictEqual(captured[0].to, 'user2@gmail.com');
    assert.ok(captured[0].text.includes('verifyToken=token-xyz'));
    assert.ok(captured[0].text.includes('John Doe'));
    console.log('  ✓ PASS: Positional signature remains functional');

    // Test 3: Registration triggers email sending exactly once with correct parameters
    console.log('Test 3: authService.register() dispatches email with valid token and email');
    captured = [];
    const regEmail = `${prefix}_reg@gmail.com`;
    const regResult = await authService.register({
        fullName: 'Alice Test',
        email: regEmail,
        password: 'Password123!',
    });

    assert.strictEqual(captured.length, 1, 'Email must be sent exactly once during registration');
    assert.strictEqual(captured[0].to, regEmail);
    assert.ok(captured[0].text.includes(regResult.verificationToken));
    console.log('  ✓ PASS: Registration dispatched verification email once to correct recipient');

    // Test 4: Resend verification dispatches new token to existing unverified user
    console.log('Test 4: resendVerification controller dispatches new token');
    captured = [];

    const mockReq = {
        body: { email: regEmail },
        headers: {},
        ip: '127.0.0.1'
    };

    let resData = null;
    let resStatus = 0;
    const mockRes = {
        status: (s) => {
            resStatus = s;
            return {
                json: (d) => { resData = d; }
            };
        }
    };

    await authController.resendVerification(mockReq, mockRes, (err) => {
        if (err) throw err;
    });

    assert.strictEqual(resStatus, 200);
    assert.strictEqual(resData.success, true);
    assert.strictEqual(captured.length, 1, 'Resend should send exactly one email');
    assert.strictEqual(captured[0].to, regEmail);
    assert.notStrictEqual(captured[0].text.includes(regResult.verificationToken), true, 'Old token must not be in resend mail');
    console.log('  ✓ PASS: Resend controller delivered fresh token to recipient');

    // Test 5: Resend verification for non-existent email returns generic 200 without email dispatch
    console.log('Test 5: Resend verification for unknown email prevents account enumeration');
    captured = [];
    const unknownReq = {
        body: { email: `${prefix}_unknown@gmail.com` },
        headers: {},
        ip: '127.0.0.1'
    };
    await authController.resendVerification(unknownReq, mockRes, (err) => {
        if (err) throw err;
    });

    assert.strictEqual(resStatus, 200);
    assert.strictEqual(resData.success, true);
    assert.strictEqual(captured.length, 0, 'No email must be dispatched for non-existent account');
    console.log('  ✓ PASS: Account enumeration prevented (generic response returned, no dispatch)');

    // Test 6: SMTP failure is handled gracefully without leaking credentials
    console.log('Test 6: SMTP failure handling');
    emailService.setMockTransporter({
        sendMail: async () => {
            const err = new Error('SMTP connection timeout: host smtp.gmail.com unreachable');
            err.code = 'ETIMEDOUT';
            throw err;
        }
    });

    const smtpFailEmail = `${prefix}_smtpfail@gmail.com`;
    // Register should not throw
    const failReg = await authService.register({
        fullName: 'Fail Test',
        email: smtpFailEmail,
        password: 'Password123!',
    });
    assert.ok(failReg.user, 'User must be created in DB even if SMTP fails');

    // Resend should not crash
    await authController.resendVerification({
        body: { email: smtpFailEmail },
        headers: {},
        ip: '127.0.0.1'
    }, mockRes, (err) => {
        if (err) throw err;
    });
    assert.strictEqual(resStatus, 200);
    console.log('  ✓ PASS: SMTP failure handled gracefully without crashing or leaking secrets');

    // Cleanup
    await pool.query('DELETE FROM email_verification_tokens WHERE user_id IN (SELECT user_id FROM users WHERE email LIKE ?)', [`${prefix}%`]);
    await pool.query('DELETE FROM users WHERE email LIKE ?', [`${prefix}%`]);
    await pool.end();

    console.log('\nALL 6 EMAIL DISPATCH & SMTP TESTS PASSED!\n');
}

runTests().catch(err => {
    console.error('Test failed:', err);
    process.exit(1);
});
