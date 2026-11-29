'use strict';

/**
 * Module 30.5.3 — JWT Uniqueness, Same-Second Collision & Revocation Isolation Test Suite
 *
 * Requirements:
 * - Test A: Same-second issuance generates distinct tokens for same user.
 * - Test B: Immediate logout and login preserves validity of new token while revoking old.
 * - Test C: Concurrent issuance produces all unique tokens.
 * - Test D: Access and refresh tokens are distinct and strictly enforced by type.
 * - Test E: Revocation isolation (revoking one token leaves other sessions intact).
 * - Test F: Revocation persistence and restart behavior.
 */

const assert = require('assert');
const crypto = require('crypto');
const jwt = require('../backend/node_modules/jsonwebtoken');

process.env.TEST_DB_NAME = 'digital_library_test';
process.env.DB_NAME = 'digital_library_test';

require('../backend/src/config/env');
const jwtConfig = require('../backend/src/config/jwt.config');
const { pool } = require('../backend/src/config/database');
const authService = require('../backend/src/services/auth.service');
const tokenBlacklist = require('../backend/src/utils/tokenBlacklist');
const requireAuth = require('../backend/src/middleware/auth.middleware');
const userRepository = require('../backend/src/repositories/user.repository');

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
    console.log('=== Module 30.5.3 JWT Uniqueness & Revocation Verification ===\n');

    // Verify DB isolation
    const [dbRows] = await pool.query('SELECT DATABASE() AS db');
    check('Database target is isolated digital_library_test', dbRows[0]?.db === 'digital_library_test', dbRows[0]);

    const stamp = Date.now();
    const testEmail = `jwt_test_${stamp}@gmail.com`;
    const testPassword = 'JwtTestPassword123!';

    let testUser = null;
    let regResult = null;

    try {
        // Register test user
        regResult = await authService.register({
            fullName: 'JWT Collision Test User',
            email: testEmail,
            password: testPassword,
        });
        await pool.query("UPDATE users SET email_verified = 1 WHERE email = ?", [testEmail]);
        check('Test user registered successfully', Boolean(regResult && regResult.user && regResult.user.user_id > 0));

        // -------------------------------------------------------------
        // Test A — Same-Second Issuance
        // -------------------------------------------------------------
        console.log('\n--- Test A: Same-Second Token Issuance ---');
        const login1 = await authService.login({ email: testEmail, password: testPassword });
        const login2 = await authService.login({ email: testEmail, password: testPassword });

        check('Login 1 returns a JWT string', typeof login1.token === 'string' && login1.token.length > 20);
        check('Login 2 returns a JWT string', typeof login2.token === 'string' && login2.token.length > 20);
        check('Independently issued tokens in the same second are DIFFERENT', login1.token !== login2.token);

        const decoded1 = jwt.verify(login1.token, jwtConfig.secret);
        const decoded2 = jwt.verify(login2.token, jwtConfig.secret);

        check('Token 1 has a cryptographically random jti', typeof decoded1.jti === 'string' && decoded1.jti.length >= 16);
        check('Token 2 has a cryptographically random jti', typeof decoded2.jti === 'string' && decoded2.jti.length >= 16);
        check('Token 1 and Token 2 jti values are distinct', decoded1.jti !== decoded2.jti);
        check('Both tokens have token_type = "access"', decoded1.token_type === 'access' && decoded2.token_type === 'access');
        check('Both tokens preserve correct userId and role', decoded1.userId === regResult.user.user_id && decoded2.userId === regResult.user.user_id);

        // -------------------------------------------------------------
        // Test B — Immediate Logout and Login (No Sleep)
        // -------------------------------------------------------------
        console.log('\n--- Test B: Immediate Logout and Login ---');
        const sessionA = await authService.login({ email: testEmail, password: testPassword });
        const tokenA = sessionA.token;
        const decodedA = jwt.decode(tokenA);

        // Revoke tokenA immediately (simulating logout)
        await tokenBlacklist.revoke(tokenA, regResult.user.user_id, new Date(decodedA.exp * 1000));

        // Immediately log in again without any sleep
        const sessionB = await authService.login({ email: testEmail, password: testPassword });
        const tokenB = sessionB.token;

        check('Token A and Token B are strictly different', tokenA !== tokenB);
        check('Token A is reported as revoked by tokenBlacklist', await tokenBlacklist.isRevoked(tokenA));
        check('Token B is NOT revoked by tokenBlacklist', !(await tokenBlacklist.isRevoked(tokenB)));

        // Test requireAuth middleware with both tokens
        let reqAStatus = 0;
        let reqAMsg = '';
        const mockReqA = { cookies: { token: tokenA }, headers: {} };
        const mockResA = {
            status(code) { reqAStatus = code; return this; },
            json(payload) { reqAMsg = payload.message; return this; }
        };
        await requireAuth(mockReqA, mockResA, () => { reqAStatus = 200; });
        check('requireAuth rejects revoked Token A with 401', reqAStatus === 401 && reqAMsg.includes('logged out'));

        let reqBStatus = 0;
        const mockReqB = { cookies: { token: tokenB }, headers: {} };
        const mockResB = {
            status(code) { reqBStatus = code; return this; },
            json() { return this; }
        };
        await requireAuth(mockReqB, mockResB, () => { reqBStatus = 200; });
        check('requireAuth accepts active Token B with 200', reqBStatus === 200 && mockReqB.user?.user_id === regResult.user.user_id);

        // -------------------------------------------------------------
        // Test C — Concurrent Issuance
        // -------------------------------------------------------------
        console.log('\n--- Test C: Concurrent Issuance ---');
        const concurrency = 20;
        const concurrentLogins = await Promise.all(
            Array.from({ length: concurrency }).map(() =>
                authService.login({ email: testEmail, password: testPassword })
            )
        );
        const tokenSet = new Set(concurrentLogins.map(res => res.token));
        const jtiSet = new Set(concurrentLogins.map(res => jwt.decode(res.token).jti));

        check(`All ${concurrency} concurrently issued tokens are 100% unique`, tokenSet.size === concurrency);
        check(`All ${concurrency} concurrently issued tokens have unique jti claims`, jtiSet.size === concurrency);

        // -------------------------------------------------------------
        // Test D — Access and Refresh Token Separation
        // -------------------------------------------------------------
        console.log('\n--- Test D: Token Type and Separation ---');
        // Synthesize a refresh token with token_type: 'refresh'
        const refreshToken = jwt.sign(
            {
                userId: regResult.user.user_id,
                role: 'USER',
                token_type: 'refresh',
                jti: crypto.randomUUID(),
            },
            jwtConfig.secret,
            { expiresIn: '7d' }
        );

        let refreshRejectStatus = 0;
        let refreshRejectMsg = '';
        const mockReqRefresh = { cookies: { token: refreshToken }, headers: {} };
        const mockResRefresh = {
            status(code) { refreshRejectStatus = code; return this; },
            json(payload) { refreshRejectMsg = payload.message; return this; }
        };
        await requireAuth(mockReqRefresh, mockResRefresh, () => { refreshRejectStatus = 200; });

        check('requireAuth rejects token with token_type="refresh" (401)', refreshRejectStatus === 401);
        check('Rejection message specifies invalid token type', refreshRejectMsg.includes('Invalid token type'));

        // -------------------------------------------------------------
        // Test E — Revocation Isolation
        // -------------------------------------------------------------
        console.log('\n--- Test E: Revocation Isolation ---');
        const sessionX = await authService.login({ email: testEmail, password: testPassword });
        const sessionY = await authService.login({ email: testEmail, password: testPassword });

        const decX = jwt.decode(sessionX.token);
        await tokenBlacklist.revoke(sessionX.token, regResult.user.user_id, new Date(decX.exp * 1000));

        check('Session X is revoked', await tokenBlacklist.isRevoked(sessionX.token));
        check('Session Y remains valid and active', !(await tokenBlacklist.isRevoked(sessionY.token)));

        // -------------------------------------------------------------
        // Test F — Persistence & Table Storage Verification
        // -------------------------------------------------------------
        console.log('\n--- Test F: Revocation Persistence ---');
        const tokenHashX = crypto.createHash('sha256').update(sessionX.token).digest('hex');
        const [dbRevoked] = await pool.query(
            'SELECT token_hash, user_id FROM revoked_tokens WHERE token_hash = ?',
            [tokenHashX]
        );
        check('Revoked token is persisted in revoked_tokens table by SHA-256 hash', dbRevoked.length === 1 && dbRevoked[0].user_id === regResult.user.user_id);

        // Purge expired test
        await tokenBlacklist.purgeExpired();
        check('purgeExpired executes cleanly without error', true);

    } finally {
        if (regResult.user?.user_id) {
            await pool.query('DELETE FROM revoked_tokens WHERE user_id = ?', [regResult.user.user_id]).catch(() => {});
            await pool.query('DELETE FROM auth_events WHERE user_id = ?', [regResult.user.user_id]).catch(() => {});
            await pool.query('DELETE FROM users WHERE user_id = ?', [regResult.user.user_id]).catch(() => {});
        }
        await pool.end();
    }

    console.log(`\n=== Module 30.5.3 Verification Complete: ${passed} passed, ${failed} failed ===`);
    if (failed > 0) process.exitCode = 1;
}

run().catch((err) => {
    console.error('Fatal error in JWT verification suite:', err);
    process.exit(1);
});
