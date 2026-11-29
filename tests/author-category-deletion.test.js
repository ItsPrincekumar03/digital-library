'use strict';

/**
 * Author & Category Permanent Deletion — Verification Suite
 *
 * Run:
 *   TEST_DB_NAME=digital_library_test node tests/author-category-deletion.test.js
 */

if (process.env.TEST_DB_NAME !== 'digital_library_test') {
    console.error('Test blocked: TEST_DB_NAME must equal digital_library_test.');
    process.exit(1);
}

process.env.DB_NAME = process.env.TEST_DB_NAME;

const fs = require('fs');
const path = require('path');
const http = require('http');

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

async function createSyntheticAccount(baseUrl, email, password, roleName) {
    await apiRequest(baseUrl, 'POST', '/api/auth/register', {
        fullName: `Test ${roleName}`,
        email,
        password,
    });
    const [roleRows] = await pool.query('SELECT role_id FROM roles WHERE role_name = ? LIMIT 1', [roleName]);
    await pool.query(
        'UPDATE users SET role_id = ?, email_verified = 1, is_active = 1 WHERE email = ?',
        [roleRows[0]?.role_id, email]
    );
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
    const adminEmail = `ac_admin_${stamp}@gmail.com`;
    const userEmail = `ac_user_${stamp}@gmail.com`;
    const password = 'TestPassword123!';

    const createdUserIds = [];
    const createdBookIds = [];
    const createdAuthorIds = [];
    const createdCategoryIds = [];

    try {
        const admin = await createSyntheticAccount(baseUrl, adminEmail, password, 'ADMIN');
        const user = await createSyntheticAccount(baseUrl, userEmail, password, 'USER');
        createdUserIds.push(admin.userId, user.userId);
        assert('Synthetic admin and user authenticated', Boolean(admin.cookieHeader && user.cookieHeader), true);

        // Seed unused & used authors
        const [aUnused] = await pool.query('INSERT INTO authors (name) VALUES (?)', [`Unused Author ${stamp}`]);
        const [aUsed] = await pool.query('INSERT INTO authors (name) VALUES (?)', [`Used Author ${stamp}`]);
        createdAuthorIds.push(aUnused.insertId, aUsed.insertId);

        // Seed unused & used categories
        const [cUnused] = await pool.query('INSERT INTO categories (name) VALUES (?)', [`Unused Category ${stamp}`]);
        const [cUsed] = await pool.query('INSERT INTO categories (name) VALUES (?)', [`Used Category ${stamp}`]);
        createdCategoryIds.push(cUnused.insertId, cUsed.insertId);

        // Seed a book referencing aUsed and cUsed
        const bookTitle = `Protected Book ${stamp}`;
        const [bRes] = await pool.query(
            `INSERT INTO books (owner_id, title, status) VALUES (?, ?, 'PUBLISHED')`,
            [admin.userId, bookTitle]
        );
        const bookId = bRes.insertId;
        createdBookIds.push(bookId);
        await pool.query('INSERT INTO book_authors (book_id, author_id) VALUES (?, ?)', [bookId, aUsed.insertId]);
        await pool.query('INSERT INTO book_categories (book_id, category_id) VALUES (?, ?)', [bookId, cUsed.insertId]);

        // 1. Unauthorized & validation checks
        const unauthAuthor = await apiRequest(baseUrl, 'DELETE', `/api/authors/${aUnused.insertId}`);
        assert('Unauthenticated DELETE /api/authors/:id rejected (401)', unauthAuthor.status === 401, unauthAuthor.status);

        const nonAdminAuthor = await apiRequest(baseUrl, 'DELETE', `/api/authors/${aUnused.insertId}`, null, user);
        assert('Non-admin DELETE /api/authors/:id rejected (403)', nonAdminAuthor.status === 403, nonAdminAuthor.status);

        const unauthCat = await apiRequest(baseUrl, 'DELETE', `/api/categories/${cUnused.insertId}`);
        assert('Unauthenticated DELETE /api/categories/:id rejected (401)', unauthCat.status === 401, unauthCat.status);

        const nonAdminCat = await apiRequest(baseUrl, 'DELETE', `/api/categories/${cUnused.insertId}`, null, user);
        assert('Non-admin DELETE /api/categories/:id rejected (403)', nonAdminCat.status === 403, nonAdminCat.status);

        const badAuthorId = await apiRequest(baseUrl, 'DELETE', '/api/authors/abc', null, admin);
        assert('Invalid author ID rejected (400)', badAuthorId.status === 400, badAuthorId.status);

        const badCatId = await apiRequest(baseUrl, 'DELETE', '/api/categories/abc', null, admin);
        assert('Invalid category ID rejected (400)', badCatId.status === 400, badCatId.status);

        const missingAuthor = await apiRequest(baseUrl, 'DELETE', '/api/authors/999999999', null, admin);
        assert('Non-existent author returns 404', missingAuthor.status === 404, missingAuthor.status);

        const missingCat = await apiRequest(baseUrl, 'DELETE', '/api/categories/999999999', null, admin);
        assert('Non-existent category returns 404', missingCat.status === 404, missingCat.status);

        // 2. Delete unused author
        const delUnusedAuthor = await apiRequest(baseUrl, 'DELETE', `/api/authors/${aUnused.insertId}`, null, admin);
        assert('Admin deletes unused author (200)', delUnusedAuthor.status === 200 && delUnusedAuthor.data?.success === true, delUnusedAuthor);

        const [aUnusedRows] = await pool.query('SELECT author_id FROM authors WHERE author_id = ?', [aUnused.insertId]);
        assert('Unused author removed from DB', aUnusedRows.length === 0, aUnusedRows.length);

        // 3. Delete author associated with books -> 409 Conflict with book title
        const getUsedAuthor = await apiRequest(baseUrl, 'GET', `/api/authors/${aUsed.insertId}`, null, admin);
        assert(
            'GET /api/authors/:id includes associated_books and book_count',
            getUsedAuthor.status === 200 &&
            getUsedAuthor.data?.data?.author?.book_count === 1 &&
            getUsedAuthor.data?.data?.author?.associated_books?.[0]?.title === bookTitle,
            getUsedAuthor.data
        );

        const delUsedAuthor = await apiRequest(baseUrl, 'DELETE', `/api/authors/${aUsed.insertId}`, null, admin);
        assert(
            'Deleting author associated with books rejected (409) with book title',
            delUsedAuthor.status === 409 &&
            delUsedAuthor.data?.code === 'AUTHOR_HAS_BOOKS' &&
            delUsedAuthor.data?.message?.includes(bookTitle) &&
            delUsedAuthor.data?.data?.books?.[0]?.title === bookTitle,
            delUsedAuthor
        );

        // 4. Delete unused category
        const delUnusedCat = await apiRequest(baseUrl, 'DELETE', `/api/categories/${cUnused.insertId}`, null, admin);
        assert('Admin deletes unused category (200)', delUnusedCat.status === 200 && delUnusedCat.data?.success === true, delUnusedCat);

        const [cUnusedRows] = await pool.query('SELECT category_id FROM categories WHERE category_id = ?', [cUnused.insertId]);
        assert('Unused category removed from DB', cUnusedRows.length === 0, cUnusedRows.length);

        // 5. Delete category associated with books -> 409 Conflict with book title
        const getUsedCat = await apiRequest(baseUrl, 'GET', `/api/categories/${cUsed.insertId}`, null, admin);
        assert(
            'GET /api/categories/:id includes associated_books and book_count',
            getUsedCat.status === 200 &&
            getUsedCat.data?.data?.category?.book_count === 1 &&
            getUsedCat.data?.data?.category?.associated_books?.[0]?.title === bookTitle,
            getUsedCat.data
        );

        const delUsedCat = await apiRequest(baseUrl, 'DELETE', `/api/categories/${cUsed.insertId}`, null, admin);
        assert(
            'Deleting category associated with books rejected (409) with book title',
            delUsedCat.status === 409 &&
            delUsedCat.data?.code === 'CATEGORY_HAS_BOOKS' &&
            delUsedCat.data?.message?.includes(bookTitle) &&
            delUsedCat.data?.data?.books?.[0]?.title === bookTitle,
            delUsedCat
        );

        // 6. Verify existing book & relations remain completely intact
        const [bookCheck] = await pool.query('SELECT book_id FROM books WHERE book_id = ?', [bookId]);
        const [baCheck] = await pool.query('SELECT book_id FROM book_authors WHERE book_id = ? AND author_id = ?', [bookId, aUsed.insertId]);
        const [bcCheck] = await pool.query('SELECT book_id FROM book_categories WHERE book_id = ? AND category_id = ?', [bookId, cUsed.insertId]);
        assert(
            'Existing book and author/category relationships remain intact',
            bookCheck.length === 1 && baCheck.length === 1 && bcCheck.length === 1,
            { bookCheck: bookCheck.length, baCheck: baCheck.length, bcCheck: bcCheck.length }
        );

        // 7. Frontend contract checks
        const adminHtml = fs.readFileSync(path.resolve(__dirname, '../frontend/admin.html'), 'utf8');
        const adminJs = fs.readFileSync(path.resolve(__dirname, '../frontend/js/pages/admin.js'), 'utf8');
        assert(
            'admin.html includes authors-summary and categories-summary count elements',
            adminHtml.includes('id="authors-summary"') && adminHtml.includes('id="categories-summary"'),
            true
        );
        assert(
            'admin.js implements deleteAuthor, deleteCategory, dependency modal, and list refresh',
            adminJs.includes('async function deleteAuthor(') &&
            adminJs.includes('async function deleteCategory(') &&
            adminJs.includes('hideConfirm: true') &&
            adminJs.includes('api.delete(`/authors/') &&
            adminJs.includes('api.delete(`/categories/'),
            true
        );
    } finally {
        for (const bid of createdBookIds) {
            await pool.query('DELETE FROM books WHERE book_id = ?', [bid]).catch(() => {});
        }
        for (const aid of createdAuthorIds) {
            await pool.query('DELETE FROM authors WHERE author_id = ?', [aid]).catch(() => {});
        }
        for (const cid of createdCategoryIds) {
            await pool.query('DELETE FROM categories WHERE category_id = ?', [cid]).catch(() => {});
        }
        for (const uid of createdUserIds) {
            await pool.query('DELETE FROM auth_events WHERE user_id = ?', [uid]).catch(() => {});
            await pool.query('DELETE FROM users WHERE user_id = ?', [uid]).catch(() => {});
        }
        await pool.end().catch(() => {});
        await new Promise((resolve) => server.close(resolve));
    }

    console.log(`\n=== Author & Category Deletion Suite Result: ${passed} passed, ${failed} failed ===`);
    if (failed > 0) process.exit(1);
}

run().catch((err) => {
    console.error('[FATAL]', err);
    process.exit(1);
});
