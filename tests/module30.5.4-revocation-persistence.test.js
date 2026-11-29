'use strict';

/**
 * Module 30.5.4 — JWT Revocation Persistence & Fail-Closed Security Suite
 *
 * Requirements:
 * - Test 1: Persistence Across Restarts (Subprocess isolated verification)
 *   1. Authenticate test user
 *   2. Save access token
 *   3. Log out and revoke token
 *   4. Verify DB contains SHA-256 token hash
 *   5. Stop application process
 *   6. Start fresh application process
 *   7. Attempt authentication with old token -> HTTP 401
 *   8. Issue new token and verify it works -> HTTP 200
 *
 * - Test 2: Fail-Closed Behavior (Database Unavailability)
 *   - When database is unreachable during revocation check or user lookup:
 *   - Must NOT silently accept the token
 *   - Must return HTTP 503 SERVICE_UNAVAILABLE
 *   - No private or admin resources accessible during DB failure
 *   - Normal auth resumes when DB returns
 *
 * - Test 3: Expiry and Independent Cleanup
 *   - Expired records safely purged
 *   - Unexpired revoked tokens remain rejected
 *   - Purging expired record does not affect other valid records
 *   - Token expiration and revocation independently enforced
 */

const assert = require('assert');
const crypto = require('crypto');
const { spawn } = require('child_process');
const path = require('path');

process.env.TEST_DB_NAME = 'digital_library_test';
process.env.DB_NAME = 'digital_library_test';

require('../backend/src/config/env');
const jwt = require('../backend/node_modules/jsonwebtoken');
const jwtConfig = require('../backend/src/config/jwt.config');
const { pool } = require('../backend/src/config/database');
const authService = require('../backend/src/services/auth.service');
const tokenBlacklist = require('../backend/src/utils/tokenBlacklist');
const requireAuth = require('../backend/src/middleware/auth.middleware');

let passed = 0;
let failed = 0;

function check(description, condition, extra = '') {
    if (condition) {
        console.log(`[PASS] ${description}`);
        passed += 1;
    } else {
        console.error(`[FAIL] ${description} ->`, extra);
        failed += 1;
    }
}

async function run() {
    console.log('=== Module 30.5.4 JWT Revocation Persistence & Fail-Closed Suite ===\n');

    const [dbRows] = await pool.query('SELECT DATABASE() AS db');
    check('Database target is isolated digital_library_test', dbRows[0]?.db === 'digital_library_test', dbRows[0]);

    const stamp = Date.now();
    const testEmail = `m3054_${stamp}@gmail.com`;
    const testPassword = 'PersistPassword123!';

    let testUser = null;
    let regResult = null;

    try {
        regResult = await authService.register({
            fullName: 'Revocation Persistence User',
            email: testEmail,
            password: testPassword,
        });
        await pool.query("UPDATE users SET email_verified = 1 WHERE email = ?", [testEmail]);
        check('Test user registered successfully', Boolean(regResult && regResult.user && regResult.user.user_id > 0));

        // -------------------------------------------------------------
        // 1. Persistence Across Process Restart
        // -------------------------------------------------------------
        console.log('\n--- 1. Persistence Across Server Restart ---');
        const loginRes = await authService.login({ email: testEmail, password: testPassword });
        const oldToken = loginRes.token;
        const decodedOld = jwt.decode(oldToken);

        check('Login generated access token with jti', Boolean(decodedOld.jti));

        // Revoke token (simulate logout)
        await tokenBlacklist.revoke(oldToken, regResult.user.user_id, new Date(decodedOld.exp * 1000));

        // Verify database contains the SHA-256 token hash
        const expectedHash = crypto.createHash('sha256').update(oldToken).digest('hex');
        const [hashRows] = await pool.query(
            'SELECT token_hash, user_id FROM revoked_tokens WHERE token_hash = ?',
            [expectedHash]
        );
        check('Database contains exact SHA-256 token hash in revoked_tokens table', hashRows.length === 1 && hashRows[0].user_id === regResult.user.user_id);

        // Spawn a completely separate, clean Node.js process to simulate a server restart
        // The child process imports requireAuth and verifies oldToken has no in-memory state
        const verifyScript = `
            process.env.TEST_DB_NAME = 'digital_library_test';
            process.env.DB_NAME = 'digital_library_test';
            require('./backend/src/config/env');
            const requireAuth = require('./backend/src/middleware/auth.middleware');
            const authService = require('./backend/src/services/auth.service');
            const { pool } = require('./backend/src/config/database');

            async function testInFreshProcess() {
                const oldToken = ${JSON.stringify(oldToken)};
                let oldStatus = 0;
                let oldMsg = '';
                const mockReqOld = { cookies: { token: oldToken }, headers: {} };
                const mockResOld = {
                    status(c) { oldStatus = c; return this; },
                    json(p) { oldMsg = p.message; return this; }
                };
                await requireAuth(mockReqOld, mockResOld, () => { oldStatus = 200; });

                // Issue new token in fresh process
                const newLogin = await authService.login({ email: ${JSON.stringify(testEmail)}, password: ${JSON.stringify(testPassword)} });
                let newStatus = 0;
                const mockReqNew = { cookies: { token: newLogin.token }, headers: {} };
                const mockResNew = {
                    status(c) { newStatus = c; return this; },
                    json() { return this; }
                };
                await requireAuth(mockReqNew, mockResNew, () => { newStatus = 200; });

                await pool.end();
                process.stdout.write(JSON.stringify({ oldStatus, oldMsg, newStatus }));
            }
            testInFreshProcess().catch(err => {
                console.error(err);
                process.exit(1);
            });
        `;

        const childOutput = await new Promise((resolve, reject) => {
            const cp = spawn(process.execPath, ['-e', verifyScript], {
                cwd: path.resolve(__dirname, '..'),
                stdio: ['ignore', 'pipe', 'pipe']
            });
            let out = '';
            let err = '';
            cp.stdout.on('data', d => { out += d; });
            cp.stderr.on('data', d => { err += d; });
            cp.on('close', code => {
                if (code !== 0) reject(new Error(`Child exited with ${code}: ${err}`));
                else resolve(out);
            });
        });

        const jsonLine = childOutput.trim().split('\n').filter(l => l.trim().startsWith('{')).pop();
        const parsedChild = JSON.parse(jsonLine);
        check('Fresh server process rejects old revoked token with HTTP 401', parsedChild.oldStatus === 401);
        check('Fresh server process rejection message indicates session logged out', parsedChild.oldMsg.includes('logged out'));
        check('Fresh server process accepts newly issued token with HTTP 200', parsedChild.newStatus === 200);

        // -------------------------------------------------------------
        // 2. Fail-Closed Behavior (Database Unavailability)
        // -------------------------------------------------------------
        console.log('\n--- 2. Fail-Closed Verification During DB Unavailability ---');

        // Create an active, valid token
        const activeLogin = await authService.login({ email: testEmail, password: testPassword });
        const validToken = activeLogin.token;

        // Temporarily intercept pool.query to simulate DB outage / disconnect during auth check
        const originalPoolQuery = pool.query;
        let interceptedError = new Error('Connection lost (simulated DB failure)');
        interceptedError.code = 'PROTOCOL_CONNECTION_LOST';

        pool.query = async function() {
            throw interceptedError;
        };

        try {
            let failClosedStatus = 0;
            let failClosedBody = null;
            const mockReqOutage = { cookies: { token: validToken }, headers: {} };
            const mockResOutage = {
                status(c) { failClosedStatus = c; return this; },
                json(p) { failClosedBody = p; return this; }
            };

            await requireAuth(mockReqOutage, mockResOutage, () => {
                failClosedStatus = 200; // MUST NOT BE CALLED
            });

            check('Database unavailability fails CLOSED (never silently accepts token)', failClosedStatus !== 200);
            check('Database unavailability returns HTTP 503 SERVICE_UNAVAILABLE', failClosedStatus === 503);
            check('Response error code is SERVICE_UNAVAILABLE', failClosedBody?.code === 'SERVICE_UNAVAILABLE');
            check('Protected user object is NOT attached to request', mockReqOutage.user === undefined);

        } finally {
            // Restore pool.query
            pool.query = originalPoolQuery;
        }

        // Verify normal authentication immediately resumes after DB recovery
        let resumedStatus = 0;
        const mockReqResume = { cookies: { token: validToken }, headers: {} };
        const mockResResume = {
            status(c) { resumedStatus = c; return this; },
            json() { return this; }
        };
        await requireAuth(mockReqResume, mockResResume, () => { resumedStatus = 200; });
        check('Normal authentication resumes cleanly with HTTP 200 after DB recovery', resumedStatus === 200 && mockReqResume.user?.user_id === regResult.user.user_id);

        // -------------------------------------------------------------
        // 3. Expiry and Independent Cleanup Verification
        // -------------------------------------------------------------
        console.log('\n--- 3. Expiry and Independent Cleanup Verification ---');

        // Insert a synthetic expired revocation record (expired 1 hour ago)
        const expiredTokenHash = crypto.createHash('sha256').update('synthetic_expired_token_data').digest('hex');
        const pastDate = new Date(Date.now() - 3600000);
        await pool.query(
            'INSERT IGNORE INTO revoked_tokens (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
            [expiredTokenHash, regResult.user.user_id, pastDate]
        );

        // Insert a synthetic active revocation record (expires in 1 day)
        const activeTokenHash = crypto.createHash('sha256').update('synthetic_active_revoked_token').digest('hex');
        const futureDate = new Date(Date.now() + 86400000);
        await pool.query(
            'INSERT IGNORE INTO revoked_tokens (token_hash, user_id, expires_at) VALUES (?, ?, ?)',
            [activeTokenHash, regResult.user.user_id, futureDate]
        );

        // Verify both are initially in DB
        const [initRows] = await pool.query(
            'SELECT token_hash FROM revoked_tokens WHERE token_hash IN (?, ?)',
            [expiredTokenHash, activeTokenHash]
        );
        check('Both expired and active synthetic revocation records inserted', initRows.length === 2);

        // Run purgeExpired
        await tokenBlacklist.purgeExpired();

        // Verify expired is purged and active is retained
        const [afterPurge] = await pool.query(
            'SELECT token_hash FROM revoked_tokens WHERE token_hash IN (?, ?)',
            [expiredTokenHash, activeTokenHash]
        );
        check('Expired revocation record is purged from database', afterPurge.length === 1);
        check('Active revocation record remains intact in database', afterPurge[0]?.token_hash === activeTokenHash);

        // Clean up active synthetic hash
        await pool.query('DELETE FROM revoked_tokens WHERE token_hash = ?', [activeTokenHash]);

    } finally {
        if (regResult.user?.user_id) {
            await pool.query('DELETE FROM revoked_tokens WHERE user_id = ?', [regResult.user.user_id]).catch(() => {});
            await pool.query('DELETE FROM auth_events WHERE user_id = ?', [regResult.user.user_id]).catch(() => {});
            await pool.query('DELETE FROM users WHERE user_id = ?', [regResult.user.user_id]).catch(() => {});
        }
        await pool.end();
    }

    console.log(`\n=== Module 30.5.4 Verification Complete: ${passed} passed, ${failed} failed ===`);
    if (failed > 0) process.exitCode = 1;
}

run().catch(err => {
    console.error('Fatal error in Module 30.5.4 suite:', err);
    process.exit(1);
});
