'use strict';

/**
 * Module 30.2 - Frontend Static Serving & Security Verification Test Suite.
 */

if (process.env.TEST_DB_NAME !== 'digital_library_test') {
    console.error('Test blocked: TEST_DB_NAME must equal digital_library_test.');
    process.exit(1);
}

process.env.DB_NAME = process.env.TEST_DB_NAME;

const http = require('http');
const path = require('path');
const fs = require('fs');
const app = require('../backend/src/app');

let server;
let baseUrl;

function request(method, reqPath, options = {}) {
    return new Promise((resolve, reject) => {
        const url = new URL(reqPath, baseUrl);
        const headers = { ...(options.headers || {}) };
        const req = http.request(url, { method, headers }, (res) => {
            let body = '';
            res.on('data', (chunk) => { body += chunk; });
            res.on('end', () => {
                let json = null;
                try {
                    json = JSON.parse(body);
                } catch (_) {}
                resolve({
                    status: res.statusCode,
                    headers: res.headers,
                    body,
                    json,
                });
            });
        });
        req.on('error', reject);
        req.end();
    });
}

let passed = 0;
let failed = 0;

function check(name, actual, expected) {
    const ok = actual === expected;
    if (ok) {
        passed += 1;
        console.log(`[PASS] ${name}`);
    } else {
        failed += 1;
        console.error(`[FAIL] ${name} (expected ${expected}, got ${actual})`);
    }
}

async function run() {
    console.log('=== Starting Module 30.2 Frontend Static Serving & Security Suite ===\n');

    await new Promise((resolve) => {
        server = http.createServer(app);
        server.listen(0, '127.0.0.1', () => {
            const port = server.address().port;
            baseUrl = `http://127.0.0.1:${port}`;
            resolve();
        });
    });

    try {
        // 1. GET / returns homepage HTML
        const resRoot = await request('GET', '/');
        check('1. GET / returns 200', resRoot.status, 200);
        check('1b. GET / content-type is text/html', resRoot.headers['content-type'].includes('text/html'), true);
        check('1c. GET / contains Digital Library branding', resRoot.body.includes('Digital Library'), true);

        // 2. GET /index.html returns homepage HTML
        const resIndex = await request('GET', '/index.html');
        check('2. GET /index.html returns 200', resIndex.status, 200);
        check('2b. GET /index.html contains Digital Library branding', resIndex.body.includes('Digital Library'), true);

        // 3. Existing library.html loads
        const resLib = await request('GET', '/library.html');
        check('3. GET /library.html returns 200', resLib.status, 200);
        check('3b. GET /library.html includes library elements', resLib.body.includes('library'), true);

        // 4. Existing login.html and register.html load
        const resLogin = await request('GET', '/login.html');
        check('4a. GET /login.html returns 200', resLogin.status, 200);
        const resRegister = await request('GET', '/register.html');
        check('4b. GET /register.html returns 200', resRegister.status, 200);

        // 5. Existing profile.html loads
        const resProfile = await request('GET', '/profile.html');
        check('5. GET /profile.html returns 200', resProfile.status, 200);

        // 6. Existing private-library.html loads
        const resPrivate = await request('GET', '/private-library.html');
        check('6. GET /private-library.html returns 200', resPrivate.status, 200);

        // 7. Existing admin.html loads
        const resAdmin = await request('GET', '/admin.html');
        check('7. GET /admin.html returns 200', resAdmin.status, 200);

        // 8. CSS files load cleanly (base.css and home-profile.css)
        const resCss = await request('GET', '/css/base.css');
        check('8a. GET /css/base.css returns 200', resCss.status, 200);
        check('8b. GET /css/base.css has text/css content-type', resCss.headers['content-type'].includes('text/css'), true);

        const resCssHome = await request('GET', '/css/home-profile.css');
        check('8c. GET /css/home-profile.css returns 200', resCssHome.status, 200);

        // 9. JavaScript files load cleanly
        const resJs = await request('GET', '/js/config.js');
        check('9a. GET /js/config.js returns 200', resJs.status, 200);
        check('9b. GET /js/config.js has javascript content-type', (resJs.headers['content-type'].includes('javascript') || resJs.headers['content-type'].includes('text/plain')), true);

        // 10. Existing API health endpoint remains available
        const resHealth = await request('GET', '/api/health');
        check('10. GET /api/health returns 200', resHealth.status, 200);
        check('10b. GET /api/health returns success JSON', Boolean(resHealth.json && resHealth.json.success), true);

        // 11. Unknown API route returns JSON 404
        const resUnknownApi = await request('GET', '/api/nonexistent-route-check');
        check('11. GET /api/unknown returns 404', resUnknownApi.status, 404);
        check('11b. GET /api/unknown returns JSON error', Boolean(resUnknownApi.json && resUnknownApi.json.message === 'Route not found.'), true);

        // 12. Backend source files cannot be downloaded
        const resBackendSrc = await request('GET', '/backend/server.js');
        check('12. GET /backend/server.js blocked (404)', resBackendSrc.status, 404);

        // 13. Environment files cannot be downloaded
        const resEnv = await request('GET', '/.env');
        check('13. GET /.env blocked (404)', resEnv.status, 404);

        // 14. SQL schema dumps cannot be downloaded
        const resSql = await request('GET', '/database/schema.sql');
        check('14. GET /database/schema.sql blocked (404)', resSql.status, 404);

        // 15. Private uploaded PDFs cannot be accessed through static paths
        const resPrivatePdf = await request('GET', '/uploads/private/test.pdf');
        check('15. GET /uploads/private/* blocked (404)', resPrivatePdf.status, 404);

        // 16. Backups and git configs cannot be downloaded
        const resGit = await request('GET', '/.git/config');
        check('16. GET /.git/config blocked (404)', resGit.status, 404);

    } finally {
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
    }

    console.log(`\n=== Frontend Static Serving Suite Result: ${passed} passed, ${failed} failed ===`);
    if (failed > 0) {
        process.exit(1);
    }
}

run().catch((err) => {
    console.error('Fatal error running suite:', err);
    process.exit(1);
});
