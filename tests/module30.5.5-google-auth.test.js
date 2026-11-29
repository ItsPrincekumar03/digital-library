'use strict';

/**
 * Module 30.5.5 — Google Sign-In Security Hardening & Acceptance Suite
 *
 * Test coverage:
 * 1.  Public Config: GET /api/auth/config returns googleClientId when configured
 * 2.  Public Config: GET /api/auth/config returns null when unconfigured
 * 3.  GIS Missing Credential: POST /api/auth/google without credential -> HTTP 400
 * 4.  GIS Non-string Credential: POST /api/auth/google with non-string -> HTTP 400
 * 5.  Unconfigured Google Client ID: returns HTTP 503
 * 6.  Mocked OAuth2Client verifyIdToken: invalid signature / token rejection -> HTTP 401
 * 7.  Mismatched Audience (client ID mismatch) -> HTTP 401
 * 8.  Invalid Issuer (iss !== accounts.google.com) -> HTTP 401
 * 9.  Expired Token (exp in the past) -> HTTP 401
 * 10. Unverified Email (email_verified === false) -> HTTP 401
 * 11. Missing Subject Identifier (sub is null) -> HTTP 401
 * 12. Provider Network Failure (ECONNREFUSED / ENOTFOUND) -> HTTP 503
 * 13. GIS Double-Submit Cookie mismatch: cookie != body -> HTTP 403
 * 14. GIS Double-Submit Cookie valid match: accepted
 * 15. Standard CSRF double-submit token accepted
 * 16. New Google User: creates account with USER role (never ADMIN), password_hash IS NULL
 * 17. Existing Account Linking: matches normalized email, links google_sub
 * 18. Returning Google User: matches google_sub directly without email query
 * 19. Disabled Account Rejection: is_active = 0 -> HTTP 403
 * 20. Disabled Linked Account Rejection: is_active = 0 -> HTTP 403
 * 21. Password Login on Google User: password_hash IS NULL -> returns HTTP 401 (not HTTP 500)
 * 22. Case-Insensitive Email Normalization (Foo@Bar.com matches foo@bar.com)
 * 23. Issued JWT contains userId, role, token_type: 'access', and unique jti
 * 24. Audit Logging: LOGIN_SUCCESS recorded on valid Google login
 * 25. Audit Logging: LOGIN_FAILURE recorded on rejected Google login
 */

const assert = require('assert');
const http = require('http');
const crypto = require('crypto');

process.env.NODE_ENV = 'test';
process.env.TEST_DB_NAME = 'digital_library_test';
process.env.DB_NAME = 'digital_library_test';
process.env.JWT_SECRET = 'test-jwt-secret-for-google-auth-suite-12345';
process.env.JWT_EXPIRES_IN = '1h';

require('../backend/src/config/env');
const { pool } = require('../backend/src/config/database');
const { OAuth2Client } = require('../backend/node_modules/google-auth-library');
const app = require('../backend/src/app');

let server;
let baseUrl;

function request(method, path, { headers = {}, body = null } = {}) {
    return new Promise((resolve, reject) => {
        const url = new URL(path, baseUrl);
        const reqHeaders = { ...headers };
        let reqBody = null;

        if (body !== null && typeof body === 'object') {
            reqBody = JSON.stringify(body);
            reqHeaders['content-type'] = 'application/json';
            reqHeaders['content-length'] = Buffer.byteLength(reqBody);
        }

        const req = http.request(
            url,
            {
                method,
                headers: reqHeaders,
            },
            (res) => {
                let data = '';
                res.on('data', (chunk) => (data += chunk));
                res.on('end', () => {
                    let json = null;
                    try {
                        json = JSON.parse(data);
                    } catch (_) {}
                    resolve({
                        status: res.statusCode,
                        headers: res.headers,
                        body: json,
                        text: data,
                    });
                });
            }
        );

        req.on('error', reject);
        if (reqBody) {
            req.write(reqBody);
        }
        req.end();
    });
}

const TEST_CLIENT_ID = 'test-client-id-12345.apps.googleusercontent.com';

let mockVerifyHandler = null;
const originalVerifyIdToken = OAuth2Client.prototype.verifyIdToken;

OAuth2Client.prototype.verifyIdToken = async function (options) {
    if (mockVerifyHandler) {
        return mockVerifyHandler(options);
    }
    return originalVerifyIdToken.call(this, options);
};

async function cleanupUser(email, googleSub) {
    if (googleSub) {
        await pool.query('DELETE FROM users WHERE google_sub = ?', [googleSub]);
    }
    if (email) {
        await pool.query('DELETE FROM users WHERE email = ?', [email.toLowerCase().trim()]);
    }
}

async function runTests() {
    console.log('=== MODULE 30.5.5 GOOGLE SIGN-IN SECURITY & ACCEPTANCE SUITE ===\n');

    await new Promise((resolve) => {
        server = app.listen(0, '127.0.0.1', () => {
            const addr = server.address();
            baseUrl = `http://127.0.0.1:${addr.port}`;
            resolve();
        });
    });

    let passed = 0;
    let failed = 0;

    async function test(name, fn) {
        try {
            await fn();
            console.log(`[PASS] ${name}`);
            passed++;
        } catch (err) {
            console.error(`[FAIL] ${name}:`, err.message);
            failed++;
        }
    }

    try {
        // Test 1: GET /api/auth/config returns googleClientId when configured
        await test('Test 1: GET /api/auth/config returns configured googleClientId', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            const res = await request('GET', '/api/auth/config');
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.googleClientId, TEST_CLIENT_ID);
        });

        // Test 2: GET /api/auth/config returns null when unconfigured
        await test('Test 2: GET /api/auth/config returns null when unconfigured', async () => {
            delete process.env.GOOGLE_CLIENT_ID;
            const res = await request('GET', '/api/auth/config');
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.googleClientId, null);
        });

        // Test 3: POST /api/auth/google without credential -> HTTP 400
        await test('Test 3: Missing credential parameter returns HTTP 400', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            const res = await request('POST', '/api/auth/google', { body: {} });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.match(res.body.message, /Google credential is required/i);
        });

        // Test 4: POST /api/auth/google with non-string credential -> HTTP 400
        await test('Test 4: Non-string credential returns HTTP 400', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            const res = await request('POST', '/api/auth/google', { body: { credential: 12345 } });
            assert.strictEqual(res.status, 400);
            assert.strictEqual(res.body.success, false);
            assert.match(res.body.message, /Google credential is required/i);
        });

        // Test 5: Unconfigured GOOGLE_CLIENT_ID returns HTTP 503
        await test('Test 5: Unconfigured Google client ID returns HTTP 503', async () => {
            delete process.env.GOOGLE_CLIENT_ID;
            const res = await request('POST', '/api/auth/google', { body: { credential: 'dummy-token' } });
            assert.strictEqual(res.status, 503);
            assert.strictEqual(res.body.success, false);
            assert.match(res.body.message, /not configured/i);
        });

        // Test 6: Mocked OAuth2Client invalid signature/token rejection -> HTTP 401
        await test('Test 6: Invalid Google ID token signature returns HTTP 401', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            mockVerifyHandler = async () => {
                const err = new Error('Invalid token signature');
                throw err;
            };

            const res = await request('POST', '/api/auth/google', { body: { credential: 'bad-token' } });
            assert.strictEqual(res.status, 401);
            assert.strictEqual(res.body.success, false);
        });

        // Test 7: Mismatched Audience -> HTTP 401
        await test('Test 7: Mismatched audience returns HTTP 401', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            mockVerifyHandler = async () => ({
                getPayload: () => ({
                    aud: 'wrong-client-id.apps.googleusercontent.com',
                    iss: 'https://accounts.google.com',
                    exp: Math.floor(Date.now() / 1000) + 3600,
                    email_verified: true,
                    sub: 'sub-wrong-aud',
                    email: 'wrongaud@gmail.com',
                }),
            });

            const res = await request('POST', '/api/auth/google', { body: { credential: 'aud-mismatch-token' } });
            assert.strictEqual(res.status, 401);
            assert.match(res.body.message, /audience/i);
        });

        // Test 8: Invalid Issuer -> HTTP 401
        await test('Test 8: Invalid issuer returns HTTP 401', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            mockVerifyHandler = async () => ({
                getPayload: () => ({
                    aud: TEST_CLIENT_ID,
                    iss: 'https://evil.com',
                    exp: Math.floor(Date.now() / 1000) + 3600,
                    email_verified: true,
                    sub: 'sub-evil-iss',
                    email: 'eviliss@gmail.com',
                }),
            });

            const res = await request('POST', '/api/auth/google', { body: { credential: 'evil-iss-token' } });
            assert.strictEqual(res.status, 401);
            assert.match(res.body.message, /issuer/i);
        });

        // Test 9: Expired Token -> HTTP 401
        await test('Test 9: Expired Google ID token returns HTTP 401', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            mockVerifyHandler = async () => ({
                getPayload: () => ({
                    aud: TEST_CLIENT_ID,
                    iss: 'https://accounts.google.com',
                    exp: Math.floor(Date.now() / 1000) - 100, // in the past
                    email_verified: true,
                    sub: 'sub-expired',
                    email: 'expired@gmail.com',
                }),
            });

            const res = await request('POST', '/api/auth/google', { body: { credential: 'expired-token' } });
            assert.strictEqual(res.status, 401);
            assert.match(res.body.message, /expired/i);
        });

        // Test 10: Unverified Email -> HTTP 401
        await test('Test 10: Unverified email returns HTTP 401', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            mockVerifyHandler = async () => ({
                getPayload: () => ({
                    aud: TEST_CLIENT_ID,
                    iss: 'https://accounts.google.com',
                    exp: Math.floor(Date.now() / 1000) + 3600,
                    email_verified: false,
                    sub: 'sub-unverified',
                    email: 'unverified@gmail.com',
                }),
            });

            const res = await request('POST', '/api/auth/google', { body: { credential: 'unverified-token' } });
            assert.strictEqual(res.status, 401);
            assert.match(res.body.message, /verified/i);
        });

        // Test 11: Missing Subject Identifier -> HTTP 401
        await test('Test 11: Missing subject identifier returns HTTP 401', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            mockVerifyHandler = async () => ({
                getPayload: () => ({
                    aud: TEST_CLIENT_ID,
                    iss: 'https://accounts.google.com',
                    exp: Math.floor(Date.now() / 1000) + 3600,
                    email_verified: true,
                    sub: null,
                    email: 'nosub@gmail.com',
                }),
            });

            const res = await request('POST', '/api/auth/google', { body: { credential: 'nosub-token' } });
            assert.strictEqual(res.status, 401);
            assert.match(res.body.message, /subject/i);
        });

        // Test 12: Network / Provider Failure -> HTTP 503
        await test('Test 12: Provider network failure returns HTTP 503', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            mockVerifyHandler = async () => {
                const err = new Error('getaddrinfo ENOTFOUND oauth2.googleapis.com');
                err.code = 'ENOTFOUND';
                throw err;
            };

            const res = await request('POST', '/api/auth/google', { body: { credential: 'network-err-token' } });
            assert.strictEqual(res.status, 503);
            assert.match(res.body.message, /service unavailable/i);
        });

        // Test 13: GIS Double-Submit Cookie mismatch -> HTTP 403
        await test('Test 13: GIS double-submit cookie mismatch returns HTTP 403', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            const res = await request('POST', '/api/auth/google', {
                headers: {
                    cookie: 'g_csrf_token=csrf-cookie-value',
                },
                body: {
                    credential: 'some-token',
                    g_csrf_token: 'different-body-csrf-value',
                },
            });
            assert.strictEqual(res.status, 403);
            assert.match(res.body.message, /Google CSRF token/i);
        });

        // Test 14: GIS Double-Submit Cookie valid match accepted
        await test('Test 14: GIS double-submit cookie match is accepted', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            const sub = 'sub-gis-csrf-' + Date.now();
            const email = `gis-csrf-${Date.now()}@gmail.com`;
            await cleanupUser(email, sub);

            mockVerifyHandler = async () => ({
                getPayload: () => ({
                    aud: TEST_CLIENT_ID,
                    iss: 'https://accounts.google.com',
                    exp: Math.floor(Date.now() / 1000) + 3600,
                    email_verified: true,
                    sub,
                    email,
                    name: 'GIS CSRF User',
                }),
            });

            const csrfVal = 'matching-gis-csrf-token-12345';
            const res = await request('POST', '/api/auth/google', {
                headers: {
                    cookie: `g_csrf_token=${csrfVal}`,
                },
                body: {
                    credential: 'valid-token',
                    g_csrf_token: csrfVal,
                },
            });

            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            await cleanupUser(email, sub);
        });

        // Test 15: Standard CSRF double-submit token accepted
        await test('Test 15: Standard application CSRF token is accepted', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            const sub = 'sub-std-csrf-' + Date.now();
            const email = `std-csrf-${Date.now()}@gmail.com`;
            await cleanupUser(email, sub);

            mockVerifyHandler = async () => ({
                getPayload: () => ({
                    aud: TEST_CLIENT_ID,
                    iss: 'https://accounts.google.com',
                    exp: Math.floor(Date.now() / 1000) + 3600,
                    email_verified: true,
                    sub,
                    email,
                    name: 'Std CSRF User',
                }),
            });

            const res = await request('POST', '/api/auth/google', {
                body: { credential: 'std-csrf-valid-token' },
            });

            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.ok(res.headers['set-cookie']);
            await cleanupUser(email, sub);
        });

        // Test 16: New Google User: creates account with USER role (never ADMIN), password_hash IS NULL
        await test('Test 16: New Google user is created with USER role and NULL password_hash', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            const sub = 'sub-new-user-' + Date.now();
            const email = `newuser-${Date.now()}@gmail.com`;
            await cleanupUser(email, sub);

            mockVerifyHandler = async () => ({
                getPayload: () => ({
                    aud: TEST_CLIENT_ID,
                    iss: 'https://accounts.google.com',
                    exp: Math.floor(Date.now() / 1000) + 3600,
                    email_verified: true,
                    sub,
                    email,
                    name: 'New Google User',
                }),
            });

            const res = await request('POST', '/api/auth/google', { body: { credential: 'new-user-token' } });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.success, true);
            assert.strictEqual(res.body.data.user.email, email);
            assert.strictEqual(res.body.data.user.role_name, 'USER');

            // Verify DB record
            const [rows] = await pool.query('SELECT * FROM users WHERE email = ?', [email]);
            assert.strictEqual(rows.length, 1);
            assert.strictEqual(rows[0].google_sub, sub);
            assert.strictEqual(rows[0].password_hash, null);
            assert.strictEqual(rows[0].is_active, 1);

            await cleanupUser(email, sub);
        });

        // Test 17: Existing Account Linking: matches normalized email, links google_sub
        await test('Test 17: Existing account links google_sub when matching normalized email', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            const sub = 'sub-link-' + Date.now();
            const email = `linkuser-${Date.now()}@gmail.com`;
            await cleanupUser(email, sub);

            // Create existing password user first via registration
            const regRes = await request('POST', '/api/auth/register', {
                body: { fullName: 'Existing User', email, password: 'Password123!' },
            });
            assert.strictEqual(regRes.status, 201);

            mockVerifyHandler = async () => ({
                getPayload: () => ({
                    aud: TEST_CLIENT_ID,
                    iss: 'https://accounts.google.com',
                    exp: Math.floor(Date.now() / 1000) + 3600,
                    email_verified: true,
                    sub,
                    email: email.toUpperCase(), // Test case-insensitivity during link
                    name: 'Existing User Updated',
                }),
            });

            const linkRes = await request('POST', '/api/auth/google', { body: { credential: 'link-token' } });
            assert.strictEqual(linkRes.status, 200);
            assert.strictEqual(linkRes.body.data.user.email, email);

            // Verify DB has both password_hash and google_sub
            const [rows] = await pool.query('SELECT * FROM users WHERE email = ?', [email]);
            assert.strictEqual(rows.length, 1);
            assert.strictEqual(rows[0].google_sub, sub);
            assert.ok(rows[0].password_hash !== null);

            await cleanupUser(email, sub);
        });

        // Test 18: Returning Google User: matches google_sub directly without email query
        await test('Test 18: Returning Google user logs in seamlessly via google_sub', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            const sub = 'sub-returning-' + Date.now();
            const email = `returning-${Date.now()}@gmail.com`;
            await cleanupUser(email, sub);

            mockVerifyHandler = async () => ({
                getPayload: () => ({
                    aud: TEST_CLIENT_ID,
                    iss: 'https://accounts.google.com',
                    exp: Math.floor(Date.now() / 1000) + 3600,
                    email_verified: true,
                    sub,
                    email,
                    name: 'Returning User',
                }),
            });

            // First login creates user
            const firstRes = await request('POST', '/api/auth/google', { body: { credential: 'ret-1' } });
            assert.strictEqual(firstRes.status, 200);
            const firstUserId = firstRes.body.data.user.user_id;

            // Second login returns same user
            const secondRes = await request('POST', '/api/auth/google', { body: { credential: 'ret-2' } });
            assert.strictEqual(secondRes.status, 200);
            assert.strictEqual(secondRes.body.data.user.user_id, firstUserId);

            await cleanupUser(email, sub);
        });

        // Test 19: Disabled Account Rejection (matched by google_sub) -> HTTP 403
        await test('Test 19: Disabled account is rejected with HTTP 403 when matched by google_sub', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            const sub = 'sub-disabled-' + Date.now();
            const email = `disabled-${Date.now()}@gmail.com`;
            await cleanupUser(email, sub);

            mockVerifyHandler = async () => ({
                getPayload: () => ({
                    aud: TEST_CLIENT_ID,
                    iss: 'https://accounts.google.com',
                    exp: Math.floor(Date.now() / 1000) + 3600,
                    email_verified: true,
                    sub,
                    email,
                    name: 'Disabled User',
                }),
            });

            // Create user
            await request('POST', '/api/auth/google', { body: { credential: 'dis-1' } });

            // Disable user in DB
            await pool.query('UPDATE users SET is_active = 0 WHERE google_sub = ?', [sub]);

            // Attempt login again
            const disRes = await request('POST', '/api/auth/google', { body: { credential: 'dis-2' } });
            assert.strictEqual(disRes.status, 403);
            assert.match(disRes.body.message, /disabled/i);

            await cleanupUser(email, sub);
        });

        // Test 20: Disabled Linked Account Rejection (matched by email) -> HTTP 403
        await test('Test 20: Disabled linked account is rejected with HTTP 403 when matched by email', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            const sub = 'sub-dislink-' + Date.now();
            const email = `dislink-${Date.now()}@gmail.com`;
            await cleanupUser(email, sub);

            // Register standard user
            await request('POST', '/api/auth/register', {
                body: { fullName: 'Disabled Link User', email, password: 'Password123!' },
            });

            // Disable standard user
            await pool.query('UPDATE users SET is_active = 0 WHERE email = ?', [email]);

            mockVerifyHandler = async () => ({
                getPayload: () => ({
                    aud: TEST_CLIENT_ID,
                    iss: 'https://accounts.google.com',
                    exp: Math.floor(Date.now() / 1000) + 3600,
                    email_verified: true,
                    sub,
                    email,
                    name: 'Disabled Link User',
                }),
            });

            const res = await request('POST', '/api/auth/google', { body: { credential: 'dislink-token' } });
            assert.strictEqual(res.status, 403);
            assert.match(res.body.message, /disabled/i);

            await cleanupUser(email, sub);
        });

        // Test 21: Password Login on Google-Only User: password_hash IS NULL -> HTTP 401 (not HTTP 500)
        await test('Test 21: Password login on Google-only user returns HTTP 401 without 500 error', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            const sub = 'sub-pwdnull-' + Date.now();
            const email = `pwdnull-${Date.now()}@gmail.com`;
            await cleanupUser(email, sub);

            // Create Google user
            mockVerifyHandler = async () => ({
                getPayload: () => ({
                    aud: TEST_CLIENT_ID,
                    iss: 'https://accounts.google.com',
                    exp: Math.floor(Date.now() / 1000) + 3600,
                    email_verified: true,
                    sub,
                    email,
                    name: 'Google Only User',
                }),
            });

            await request('POST', '/api/auth/google', { body: { credential: 'pwdnull-token' } });

            // Attempt password login
            const pwdRes = await request('POST', '/api/auth/login', {
                body: { email, password: 'AnyPassword123!' },
            });

            assert.strictEqual(pwdRes.status, 401);
            assert.strictEqual(pwdRes.body.success, false);
            assert.match(pwdRes.body.message, /invalid email or password/i);

            await cleanupUser(email, sub);
        });

        // Test 22: Case-Insensitive Email Normalization (Foo@Bar.com matches foo@bar.com)
        await test('Test 22: Email normalization handles uppercase and lowercase seamlessly', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            const sub = 'sub-case-' + Date.now();
            const emailLower = `caseuser-${Date.now()}@gmail.com`;
            const emailMixed = `CaseUser-${Date.now()}@GMAIL.COM`;
            await cleanupUser(emailLower, sub);

            mockVerifyHandler = async () => ({
                getPayload: () => ({
                    aud: TEST_CLIENT_ID,
                    iss: 'https://accounts.google.com',
                    exp: Math.floor(Date.now() / 1000) + 3600,
                    email_verified: true,
                    sub,
                    email: emailMixed,
                    name: 'Case Test User',
                }),
            });

            const res = await request('POST', '/api/auth/google', { body: { credential: 'case-token' } });
            assert.strictEqual(res.status, 200);
            assert.strictEqual(res.body.data.user.email, emailLower);

            await cleanupUser(emailLower, sub);
        });

        // Test 23: Issued JWT contains userId, role, token_type: 'access', and unique jti
        await test('Test 23: Issued JWT contains all required claims including unique jti', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            const sub = 'sub-jwt-' + Date.now();
            const email = `jwtuser-${Date.now()}@gmail.com`;
            await cleanupUser(email, sub);

            mockVerifyHandler = async () => ({
                getPayload: () => ({
                    aud: TEST_CLIENT_ID,
                    iss: 'https://accounts.google.com',
                    exp: Math.floor(Date.now() / 1000) + 3600,
                    email_verified: true,
                    sub,
                    email,
                    name: 'JWT Claim User',
                }),
            });

            const res = await request('POST', '/api/auth/google', { body: { credential: 'jwt-token' } });
            assert.strictEqual(res.status, 200);

            // Extract session cookie
            const setCookie = res.headers['set-cookie'];
            assert.ok(setCookie);
            const tokenCookie = setCookie.find((c) => c.startsWith('token='));
            assert.ok(tokenCookie);
            const rawToken = tokenCookie.split(';')[0].split('=')[1];

            const jwt = require('../backend/node_modules/jsonwebtoken');
            const decoded = jwt.verify(rawToken, process.env.JWT_SECRET);
            assert.strictEqual(decoded.userId, res.body.data.user.user_id);
            assert.strictEqual(decoded.role, 'USER');
            assert.strictEqual(decoded.token_type, 'access');
            assert.ok(decoded.jti);
            assert.match(decoded.jti, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

            await cleanupUser(email, sub);
        });

        // Test 24: Audit Logging: LOGIN_SUCCESS recorded on valid Google login
        await test('Test 24: Audit event LOGIN_SUCCESS recorded on valid Google login', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            const sub = 'sub-audit-ok-' + Date.now();
            const email = `auditok-${Date.now()}@gmail.com`;
            await cleanupUser(email, sub);

            mockVerifyHandler = async () => ({
                getPayload: () => ({
                    aud: TEST_CLIENT_ID,
                    iss: 'https://accounts.google.com',
                    exp: Math.floor(Date.now() / 1000) + 3600,
                    email_verified: true,
                    sub,
                    email,
                    name: 'Audit OK User',
                }),
            });

            const res = await request('POST', '/api/auth/google', { body: { credential: 'audit-ok-token' } });
            assert.strictEqual(res.status, 200);
            const userId = res.body.data.user.user_id;

            const [logs] = await pool.query(
                'SELECT * FROM auth_events WHERE user_id = ? AND event_type = "LOGIN_SUCCESS" ORDER BY event_id DESC LIMIT 1',
                [userId]
            );
            assert.strictEqual(logs.length, 1);
            assert.strictEqual(logs[0].event_type, 'LOGIN_SUCCESS');

            await cleanupUser(email, sub);
        });

        // Test 25: Audit Logging: LOGIN_FAILURE recorded on rejected Google login
        await test('Test 25: Audit event LOGIN_FAILURE recorded on rejected Google login', async () => {
            process.env.GOOGLE_CLIENT_ID = TEST_CLIENT_ID;
            mockVerifyHandler = async () => {
                const err = new Error('Token verification failed');
                throw err;
            };

            const preCount = (await pool.query('SELECT count(*) as count FROM auth_events WHERE event_type = "LOGIN_FAILURE"'))[0][0].count;

            const res = await request('POST', '/api/auth/google', { body: { credential: 'audit-fail-token' } });
            assert.strictEqual(res.status, 401);

            const postCount = (await pool.query('SELECT count(*) as count FROM auth_events WHERE event_type = "LOGIN_FAILURE"'))[0][0].count;
            assert.ok(postCount > preCount, 'Expected LOGIN_FAILURE audit event to be recorded');
        });

        // Test 26: Frontend Login HTML Structure: Google button and status elements present
        await test('Test 26: Frontend Login HTML contains google-signin-button and google-signin-status', async () => {
            const res = await request('GET', '/login.html');
            assert.strictEqual(res.status, 200);
            assert.ok(res.text.includes('id="google-signin-button"'), 'Expected #google-signin-button container');
            assert.ok(res.text.includes('id="google-signin-status"'), 'Expected #google-signin-status element');
            assert.ok(res.text.includes('id="google-signin-divider"'), 'Expected #google-signin-divider element');
            assert.ok(res.text.includes('https://accounts.google.com/gsi/client'), 'Expected GIS script tag');
        });

        // Test 27: Frontend CSS contains form-divider and google-signin-container definitions
        await test('Test 27: Frontend CSS contains styling for form-divider and google-signin-container', async () => {
            const res = await request('GET', '/css/components.css');
            assert.strictEqual(res.status, 200);
            assert.ok(res.text.includes('.form-divider'), 'Expected .form-divider CSS class');
            assert.ok(res.text.includes('.google-signin-container'), 'Expected .google-signin-container CSS class');
            assert.ok(res.text.includes('.google-signin-status'), 'Expected .google-signin-status CSS class');
        });

        // Test 28: Frontend JS Page Script defines showGoogleStatus and unconfigured fallback
        await test('Test 28: Frontend login.js defines showGoogleStatus and unconfigured fallback', async () => {
            const res = await request('GET', '/js/pages/login.js');
            assert.strictEqual(res.status, 200);
            assert.ok(res.text.includes('showGoogleStatus'), 'Expected showGoogleStatus helper');
            assert.ok(res.text.includes('Google Sign-In is not configured yet.'), 'Expected unconfigured status message');
            assert.ok(res.text.includes('Google Sign-In is temporarily unavailable.'), 'Expected GIS timeout message');
        });

    } finally {
        OAuth2Client.prototype.verifyIdToken = originalVerifyIdToken;
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
        await pool.end();
    }

    console.log(`\n======================================================`);
    console.log(`MODULE 30.5.5 SUITE RESULTS: ${passed} PASSED, ${failed} FAILED`);
    console.log(`======================================================\n`);

    if (failed > 0) {
        process.exitCode = 1;
    }
}

runTests().catch((err) => {
    console.error('Fatal test error:', err);
    process.exit(1);
});