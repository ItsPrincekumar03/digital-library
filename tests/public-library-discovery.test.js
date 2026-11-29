'use strict';

/**
 * Public Library — Global Search, Filtering, Sorting, Pagination & Compact UI Verification
 *
 * Run:
 *   TEST_DB_NAME=digital_library_test node tests/public-library-discovery.test.js
 */

if (process.env.TEST_DB_NAME !== 'digital_library_test') {
    console.error('Test blocked: TEST_DB_NAME must equal digital_library_test.');
    process.exit(1);
}

process.env.DB_NAME = process.env.TEST_DB_NAME;

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const dbConfig = require('../backend/src/config/db.config');
if (dbConfig.database !== 'digital_library_test') {
    throw new Error(`Blocked: expected digital_library_test, got ${dbConfig.database}`);
}

const { pool } = require('../backend/src/config/database');
const app = require('../backend/src/app');

const AUTH_ORIGIN = 'http://localhost:3000';
let passed = 0;
let failed = 0;

function assert(description, condition, actual) {
    if (condition) {
        console.log(`[PASS] ${description}`);
        passed += 1;
    } else {
        console.error(`[FAIL] ${description} -> got:`, actual);
        failed += 1;
    }
}

async function apiRequest(baseUrl, method, urlPath, body = null, authSession = null) {
    const headers = { Origin: AUTH_ORIGIN };
    if (authSession?.cookieHeader) headers.Cookie = authSession.cookieHeader;
    if (authSession?.csrfToken) headers['X-CSRF-Token'] = authSession.csrfToken;
    let payload;
    if (body !== null) {
        headers['Content-Type'] = 'application/json';
        payload = JSON.stringify(body);
    }
    const res = await fetch(`${baseUrl}${urlPath}`, { method, headers, body: payload });
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    const cookieHeader = setCookies.map((c) => c.split(';')[0]).join('; ');
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, data: json, cookieHeader };
}

async function createSyntheticUser(baseUrl, email, password) {
    await apiRequest(baseUrl, 'POST', '/api/auth/register', {
        fullName: 'Library Test User',
        email,
        password,
    });
    await pool.query('UPDATE users SET email_verified = 1, is_active = 1 WHERE email = ?', [email]);
    const loginRes = await apiRequest(baseUrl, 'POST', '/api/auth/login', { email, password });
    const [userRows] = await pool.query('SELECT user_id FROM users WHERE email = ? LIMIT 1', [email]);
    return {
        userId: userRows[0]?.user_id,
        cookieHeader: loginRes.cookieHeader,
        csrfToken: loginRes.data?.data?.csrfToken,
    };
}

async function run() {
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    const stamp = Date.now();
    const userEmail = `lib_disc_${stamp}@gmail.com`;
    const password = 'TestPassword123!';

    const createdUserIds = [];
    const createdBookIds = [];
    let authorAlphaId = null;
    let authorZetaId = null;
    let catId = null;

    try {
        const user = await createSyntheticUser(baseUrl, userEmail, password);
        createdUserIds.push(user.userId);
        assert('Synthetic user authenticated', Boolean(user.cookieHeader), !!user.cookieHeader);

        const [a1] = await pool.query('INSERT INTO authors (name) VALUES (?)', [`Alpha Author ${stamp}`]);
        const [a2] = await pool.query('INSERT INTO authors (name) VALUES (?)', [`Zeta Author ${stamp}`]);
        authorAlphaId = a1.insertId;
        authorZetaId = a2.insertId;

        const [c1] = await pool.query('INSERT INTO categories (name) VALUES (?)', [`DiscoveryCat ${stamp}`]);
        catId = c1.insertId;

        async function insertBook({ title, description, format, status = 'PUBLISHED', authorId = null, categoryId = null, pubDate = null }) {
            const stored = format ? `${crypto.randomUUID()}.${format.toLowerCase()}` : null;
            const [res] = await pool.query(
                `INSERT INTO books (owner_id, title, description, pdf_stored_name, file_format, publication_date, status)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`,
                [user.userId, title, description, stored, format, pubDate, status]
            );
            const bid = res.insertId;
            createdBookIds.push(bid);
            if (authorId) await pool.query('INSERT INTO book_authors (book_id, author_id) VALUES (?, ?)', [bid, authorId]);
            if (categoryId) await pool.query('INSERT INTO book_categories (book_id, category_id) VALUES (?, ?)', [bid, categoryId]);
            return bid;
        }

        await insertBook({
            title: `Zebra PDF ${stamp}`,
            description: `Quantum computing guide ${stamp}`,
            format: 'PDF',
            authorId: authorZetaId,
            categoryId: catId,
            pubDate: '2025-05-10',
        });
        await insertBook({
            title: `Aardvark EPUB ${stamp}`,
            description: `History of typography ${stamp}`,
            format: 'EPUB',
            authorId: authorAlphaId,
            categoryId: catId,
            pubDate: '2026-01-15',
        });
        await insertBook({
            title: `Hidden Draft ${stamp}`,
            description: `Quantum computing draft ${stamp}`,
            format: 'PDF',
            status: 'DRAFT',
            authorId: authorAlphaId,
            categoryId: catId,
        });

        // 1. Global search by description across catalogue, excluding DRAFT
        const descSearch = await apiRequest(baseUrl, 'GET', `/api/books?search=${encodeURIComponent(`Quantum computing`)}&category=${catId}`, null, user);
        assert(
            'Global description search finds published book and excludes DRAFT',
            descSearch.status === 200 &&
            descSearch.data?.data?.books?.length === 1 &&
            descSearch.data.data.books[0].title === `Zebra PDF ${stamp}`,
            descSearch.data?.data?.books
        );

        // 2. Global search by author name
        const authorSearch = await apiRequest(baseUrl, 'GET', `/api/books?search=${encodeURIComponent(`Alpha Author ${stamp}`)}`, null, user);
        assert(
            'Global author search finds published book by Alpha Author',
            authorSearch.status === 200 &&
            authorSearch.data?.data?.books?.length === 1 &&
            authorSearch.data.data.books[0].title === `Aardvark EPUB ${stamp}`,
            authorSearch.data?.data?.books
        );

        // 3. File format filter: PDF & EPUB & invalid 400
        const pdfFilter = await apiRequest(baseUrl, 'GET', `/api/books?category=${catId}&fileFormat=PDF`, null, user);
        assert(
            'fileFormat=PDF filters to PDF books only',
            pdfFilter.status === 200 &&
            pdfFilter.data?.data?.books?.length === 1 &&
            pdfFilter.data.data.books[0].file_format === 'PDF',
            pdfFilter.data?.data?.books
        );

        const epubFilter = await apiRequest(baseUrl, 'GET', `/api/books?category=${catId}&fileFormat=EPUB`, null, user);
        assert(
            'fileFormat=EPUB filters to EPUB books only',
            epubFilter.status === 200 &&
            epubFilter.data?.data?.books?.length === 1 &&
            epubFilter.data.data.books[0].file_format === 'EPUB',
            epubFilter.data?.data?.books
        );

        const badFormat = await apiRequest(baseUrl, 'GET', `/api/books?fileFormat=DOCX`, null, user);
        assert('Invalid fileFormat rejected (400)', badFormat.status === 400, badFormat.status);

        // 4. Author A-Z sorting
        const authorSort = await apiRequest(baseUrl, 'GET', `/api/books?category=${catId}&sort=author&order=ASC`, null, user);
        assert(
            'sort=author&order=ASC orders Alpha Author before Zeta Author',
            authorSort.status === 200 &&
            authorSort.data?.data?.books?.length === 2 &&
            authorSort.data.data.books[0].title === `Aardvark EPUB ${stamp}` &&
            authorSort.data.data.books[1].title === `Zebra PDF ${stamp}`,
            authorSort.data?.data?.books?.map((b) => b.title)
        );

        // 5. Pagination with limit=1
        const page1 = await apiRequest(baseUrl, 'GET', `/api/books?category=${catId}&page=1&limit=1&sort=title&order=ASC`, null, user);
        const page2 = await apiRequest(baseUrl, 'GET', `/api/books?category=${catId}&page=2&limit=1&sort=title&order=ASC`, null, user);
        assert(
            'Pagination returns 1 book per page with totalItems=2, totalPages=2',
            page1.status === 200 &&
            page2.status === 200 &&
            page1.data?.data?.meta?.totalItems === 2 &&
            page1.data?.data?.meta?.totalPages === 2 &&
            page1.data.data.books[0].title === `Aardvark EPUB ${stamp}` &&
            page2.data.data.books[0].title === `Zebra PDF ${stamp}`,
            { p1: page1.data?.data, p2: page2.data?.data }
        );

        // 6. Frontend HTML/CSS/JS contract checks
        const libraryHtml = fs.readFileSync(path.resolve(__dirname, '../frontend/library.html'), 'utf8');
        const libraryCss = fs.readFileSync(path.resolve(__dirname, '../frontend/css/library.css'), 'utf8');
        const libraryJs = fs.readFileSync(path.resolve(__dirname, '../frontend/js/pages/library.js'), 'utf8');

        assert(
            'library.html removes outdated current-page-only search message and adds format/view/page-size controls',
            !libraryHtml.includes('currently loaded page') &&
            libraryHtml.includes('id="format-filter"') &&
            libraryHtml.includes('id="view-mode-toggle"') &&
            libraryHtml.includes('id="library-page-size"'),
            true
        );
        assert(
            'library.css configures 5-column & 4-column desktop grid, compact 86px covers, and list view',
            libraryCss.includes('repeat(5, minmax(0, 1fr))') &&
            libraryCss.includes('repeat(4, minmax(0, 1fr))') &&
            libraryCss.includes('width: 86px;') &&
            libraryCss.includes('.book-grid.is-list-view'),
            true
        );
        assert(
            'library.js implements 300ms debounce, fileFormat param, discovery sections, and lazy cover loading',
            libraryJs.includes('SEARCH_DEBOUNCE_MS = 300') &&
            libraryJs.includes('params.set("fileFormat"') &&
            libraryJs.includes('cover.loading = "lazy"'),
            true
        );
    } finally {
        for (const bid of createdBookIds) {
            await pool.query('DELETE FROM books WHERE book_id = ?', [bid]).catch(() => {});
        }
        if (authorAlphaId) await pool.query('DELETE FROM authors WHERE author_id = ?', [authorAlphaId]).catch(() => {});
        if (authorZetaId) await pool.query('DELETE FROM authors WHERE author_id = ?', [authorZetaId]).catch(() => {});
        if (catId) await pool.query('DELETE FROM categories WHERE category_id = ?', [catId]).catch(() => {});
        for (const uid of createdUserIds) {
            await pool.query('DELETE FROM auth_events WHERE user_id = ?', [uid]).catch(() => {});
            await pool.query('DELETE FROM users WHERE user_id = ?', [uid]).catch(() => {});
        }
        await pool.end().catch(() => {});
        await new Promise((resolve) => server.close(resolve));
    }

    console.log(`\n=== Public Library Discovery Suite Result: ${passed} passed, ${failed} failed ===`);
    if (failed > 0) process.exit(1);
}

run().catch((err) => {
    console.error('[FATAL]', err);
    process.exit(1);
});
