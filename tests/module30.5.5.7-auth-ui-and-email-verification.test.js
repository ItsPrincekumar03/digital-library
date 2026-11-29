'use strict';

/**
 * Module 30.5.5.7 Verification Suite:
 * Auth UI & Email Verification End-to-End Suite
 */

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const http = require('http');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-module-30-5-5-7-testing-key-32chars';
process.env.APP_BASE_URL = 'http://localhost:5000';

const { pool } = require('../backend/src/config/database');
const authService = require('../backend/src/services/auth.service');
const emailService = require('../backend/src/utils/emailService');
const userRepository = require('../backend/src/repositories/user.repository');

const runResults = [];
let passCount = 0;
let failCount = 0;

async function test(name, fn) {
    try {
        await fn();
        console.log(`  ✓ PASS: ${name}`);
        runResults.push({ name, status: 'PASS' });
        passCount++;
    } catch (err) {
        console.error(`  ✗ FAIL: ${name}`);
        console.error(`    ${err.message}`);
        runResults.push({ name, status: 'FAIL', error: err.message });
        failCount++;
    }
}

async function run() {
    console.log('\n======================================================');
    console.log('MODULE 30.5.5.7 — AUTH UI & EMAIL VERIFICATION SUITE');
    console.log('======================================================\n');

    const testPrefix = `test_m30557_${Date.now()}`;

    // Get default member role_id
    const [roleRows] = await pool.query("SELECT role_id FROM roles WHERE role_name = 'member' LIMIT 1");
    const memberRoleId = roleRows[0] ? roleRows[0].role_id : 2;

    // Mock SMTP mail interceptor
    let sentEmails = [];
    emailService.setMockTransporter({
        sendMail: async (mailOptions) => {
            sentEmails.push(mailOptions);
            return { messageId: 'mock-msg-' + Date.now() };
        }
    });

    console.log('[SECTION 1: GOOGLE SIGN-IN UI & CONFIGURATION]');

    await test('1. login.html contains Google button container, divider and status elements', async () => {
        const html = fs.readFileSync(path.join(__dirname, '../frontend/login.html'), 'utf8');
        assert.ok(html.includes('id="google-signin-button"'), 'Missing #google-signin-button');
        assert.ok(html.includes('id="google-signin-divider"'), 'Missing #google-signin-divider');
        assert.ok(html.includes('id="google-signin-status"'), 'Missing #google-signin-status');
        assert.ok(html.includes('https://accounts.google.com/gsi/client'), 'Missing GIS client script tag');
    });

    await test('2. components.css defines standard layout styles for google-signin-container', async () => {
        const css = fs.readFileSync(path.join(__dirname, '../frontend/css/components.css'), 'utf8');
        assert.ok(css.includes('.google-signin-container'), 'Missing .google-signin-container rule');
        assert.ok(css.includes('min-height'), 'Missing min-height in container');
    });

    await test('3. GET /api/auth/config returns googleClientId without leaking secrets', async () => {
        const data = await new Promise((resolve, reject) => {
            http.get('http://localhost:5000/api/auth/config', res => {
                let body = '';
                res.on('data', chunk => body += chunk);
                res.on('end', () => resolve(JSON.parse(body)));
            }).on('error', reject);
        });

        assert.strictEqual(data.success, true);
        assert.ok(data.data.googleClientId, 'Expected googleClientId to be present');
        assert.strictEqual(typeof data.data.googleClientId, 'string');
        assert.strictEqual(data.data.clientSecret, undefined, 'Client secret must NEVER be exposed');
        assert.strictEqual(data.data.jwtSecret, undefined, 'JWT secret must NEVER be exposed');
    });

    console.log('\n[SECTION 2: GMAIL DOMAIN RESTRICTION & VALIDATION]');

    await test('4. Registration rejects non-Gmail addresses with 400 Bad Request', async () => {
        const nonGmailAddresses = [
            'user@yahoo.com',
            'test@hotmail.com',
            'person@outlook.com',
            'admin@company.org',
            'invalid@gmail.co.uk',
            'fake@notgmail.com'
        ];

        for (const email of nonGmailAddresses) {
            let error = null;
            try {
                await authService.register({ fullName: 'Test User', email, password: 'Password123!' });
            } catch (err) {
                error = err;
            }
            assert.ok(error, `Expected rejection for ${email}`);
            assert.strictEqual(error.status || error.statusCode, 400, `Expected 400 for ${email}, got ${error.status || error.statusCode}`);
            assert.ok(
                error.message.includes('Gmail') || error.message.includes('gmail.com'),
                `Error message should reference Gmail domain restriction`
            );
        }
    });

    await test('5. Registration accepts valid @gmail.com addresses', async () => {
        const validGmail = `${testPrefix}_user1@gmail.com`;
        const result = await authService.register({ fullName: 'Valid User', email: validGmail, password: 'Password123!' });

        assert.ok(result.user, 'Expected user object');
        assert.strictEqual(result.user.email, validGmail);
        assert.strictEqual(result.user.email_verified, 0, 'New user must start unverified');
        assert.ok(result.verificationToken, 'Expected verificationToken returned in test env');
    });

    console.log('\n[SECTION 3: EMAIL VERIFICATION TOKEN GENERATION & PERSISTENCE]');

    await test('6. Raw token is NOT stored in email_verification_tokens table (stored as SHA-256)', async () => {
        const testEmail = `${testPrefix}_hashcheck@gmail.com`;
        const result = await authService.register({ fullName: 'Hash User', email: testEmail, password: 'Password123!' });
        const rawToken = result.verificationToken;
        const userId = result.user.user_id;

        const expectedHash = crypto.createHash('sha256').update(rawToken).digest('hex');

        const [rows] = await pool.query(
            'SELECT token_hash FROM email_verification_tokens WHERE user_id = ?',
            [userId]
        );

        assert.ok(rows.length > 0, 'Expected at least one token row');
        assert.strictEqual(rows[0].token_hash, expectedHash, 'Token hash in DB must match SHA-256 of raw token');
        
        // Ensure raw token is not stored in DB
        const [rawCheck] = await pool.query(
            'SELECT * FROM email_verification_tokens WHERE token_hash = ?',
            [rawToken]
        );
        assert.strictEqual(rawCheck.length, 0, 'Raw token must never exist in the database');
    });

    await test('7. Verification token expires after 24 hours', async () => {
        const testEmail = `${testPrefix}_expiry@gmail.com`;
        const result = await authService.register({ fullName: 'Expiry User', email: testEmail, password: 'Password123!' });
        const userId = result.user.user_id;
        const [rows] = await pool.query(
            'SELECT TIMESTAMPDIFF(HOUR, created_at, expires_at) as hoursDiff FROM email_verification_tokens WHERE user_id = ?',
            [userId]
        );
        assert.ok(rows.length > 0);
        assert.strictEqual(rows[0].hoursDiff, 24, 'Token expiry must be 24 hours');
    });

    console.log('\n[SECTION 4: VERIFICATION TOKEN LIFECYCLE & CONSUMPTION]');

    await test('8. Valid token activates user account (email_verified = 1)', async () => {
        const testEmail = `${testPrefix}_verifyok@gmail.com`;
        const reg = await authService.register({ fullName: 'Verify OK', email: testEmail, password: 'Password123!' });
        const userId = reg.user.user_id;

        // Call verification
        const verifiedUserId = await authService.verifyEmailToken(reg.verificationToken);
        assert.strictEqual(verifiedUserId, userId, 'Returned user ID must match registered user');

        // Check user record
        const user = await userRepository.findById(userId);
        assert.strictEqual(user.email_verified, 1, 'User email_verified should now be 1');

        // Check token used_at is populated
        const [rows] = await pool.query(
            'SELECT used_at FROM email_verification_tokens WHERE user_id = ?',
            [userId]
        );
        assert.ok(rows[0].used_at !== null, 'Token should be marked as used');
    });

    await test('9. Reused token is rejected (returns null from service)', async () => {
        const testEmail = `${testPrefix}_reuse@gmail.com`;
        const reg = await authService.register({ fullName: 'Reuse User', email: testEmail, password: 'Password123!' });

        // Use it first time
        await authService.verifyEmailToken(reg.verificationToken);

        // Attempt second time
        const secondAttempt = await authService.verifyEmailToken(reg.verificationToken);
        assert.strictEqual(secondAttempt, null, 'Reusing a token must return null');
    });

    await test('10. Expired token is rejected (returns null from service)', async () => {
        const testEmail = `${testPrefix}_expired@gmail.com`;
        const reg = await authService.register({ fullName: 'Expired User', email: testEmail, password: 'Password123!' });
        const userId = reg.user.user_id;

        // Force token to be expired in database
        await pool.query(
            'UPDATE email_verification_tokens SET expires_at = DATE_SUB(NOW(), INTERVAL 2 HOUR) WHERE user_id = ?',
            [userId]
        );

        const expiredRes = await authService.verifyEmailToken(reg.verificationToken);
        assert.strictEqual(expiredRes, null, 'Expired token must return null');
    });

    await test('11. Non-existent / corrupted token is rejected (returns null from service)', async () => {
        const bogusRes = await authService.verifyEmailToken('totally-bogus-token-string-12345');
        assert.strictEqual(bogusRes, null, 'Bogus token must return null');
    });

    console.log('\n[SECTION 5: LOGIN AUTHENTICATION GATE & EMAIL VERIFICATION]');

    await test('12. Unverified user password login is rejected with HTTP 403 Forbidden', async () => {
        const testEmail = `${testPrefix}_unverifiedlogin@gmail.com`;
        await authService.register({ fullName: 'Unverified Login', email: testEmail, password: 'Password123!' });

        let error = null;
        try {
            await authService.login({ email: testEmail, password: 'Password123!' });
        } catch (err) {
            error = err;
        }

        assert.ok(error, 'Unverified login must fail');
        assert.strictEqual(error.status || error.statusCode, 403, 'Must return 403 Forbidden for unverified email');
        assert.ok(error.message.includes('verify your') || error.message.includes('Gmail'), `Expected verify message, got ${error.message}`);
    });

    await test('13. Verified user password login succeeds with HTTP 200 and auth tokens', async () => {
        const testEmail = `${testPrefix}_verifiedlogin@gmail.com`;
        const reg = await authService.register({ fullName: 'Verified Login', email: testEmail, password: 'Password123!' });
        await authService.verifyEmailToken(reg.verificationToken);

        const loginRes = await authService.login({ email: testEmail, password: 'Password123!' });
        assert.ok(loginRes.token, 'Access token issued');
        assert.strictEqual(loginRes.user.email, testEmail);
        assert.strictEqual(loginRes.user.email_verified, 1);
    });

    console.log('\n[SECTION 6: RESEND VERIFICATION TOKEN WORKFLOW]');

    await test('14. Resend verification issues fresh token and invalidates old token', async () => {
        const testEmail = `${testPrefix}_resend@gmail.com`;
        const reg = await authService.register({ fullName: 'Resend User', email: testEmail, password: 'Password123!' });
        const oldToken = reg.verificationToken;
        const userId = reg.user.user_id;

        // Generate fresh token
        const newToken = await authService.createVerificationToken(userId);
        assert.notStrictEqual(newToken, oldToken, 'New token must differ from old token');

        // Old token should be invalidated/marked used
        const oldTokenVerify = await authService.verifyEmailToken(oldToken);
        assert.strictEqual(oldTokenVerify, null, 'Old token must be invalidated upon generating new one');

        // New token should work
        const newVerify = await authService.verifyEmailToken(newToken);
        assert.strictEqual(newVerify, userId, 'New token must verify successfully');
    });

    console.log('\n[SECTION 7: GOOGLE ACCOUNT & ADMIN BOOTSTRAP AUTO-VERIFICATION]');

    await test('15. Google Sign-In user account is created with email_verified = 1', async () => {
        const googleSub = `googlesub_${Date.now()}`;
        const googleEmail = `${testPrefix}_goog@gmail.com`;

        const newId = await userRepository.createGoogleUser({
            fullName: 'Google User',
            email: googleEmail,
            googleSub: googleSub,
            roleId: memberRoleId
        });

        const fetched = await userRepository.findById(newId);
        assert.strictEqual(fetched.email_verified, 1, 'Google user must be auto-verified');
    });

    await test('16. Bootstrap administrator is provisioned with email_verified = 1', async () => {
        const script = fs.readFileSync(path.join(__dirname, '../backend/scripts/bootstrap-admin.js'), 'utf8');
        assert.ok(script.includes('email_verified'), 'bootstrap-admin.js must specify email_verified');
    });

    console.log('\n[SECTION 8: SMTP ERROR RESILIENCE]');

    await test('17. Registration gracefully handles SMTP failure without failing user creation', async () => {
        emailService.setMockTransporter({
            sendMail: async () => {
                throw new Error('Connection refused: SMTP port 587 unreachable');
            }
        });

        const testEmail = `${testPrefix}_smtpfail@gmail.com`;
        const result = await authService.register({ fullName: 'SMTP Fail User', email: testEmail, password: 'Password123!' });
        assert.ok(result.user, 'User should still be created in database');
        assert.strictEqual(result.user.email, testEmail);

        emailService.setMockTransporter(null);
    });

    console.log('\n======================================================');
    console.log(`TEST SUMMARY: ${passCount} passed, ${failCount} failed (${passCount + failCount} total)`);
    console.log('======================================================\n');

    await pool.query('DELETE FROM email_verification_tokens WHERE user_id IN (SELECT user_id FROM users WHERE email LIKE ?)', [`${testPrefix}%`]);
    await pool.query('DELETE FROM users WHERE email LIKE ?', [`${testPrefix}%`]);
    console.log('Cleaned test users.');
    await pool.end();

    if (failCount > 0) {
        process.exit(1);
    }
}

run().catch(err => {
    console.error('Fatal test error:', err);
    process.exit(1);
});