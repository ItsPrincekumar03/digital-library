'use strict';

/**
 * Author & Category Management (Archive, Restore, Duplicate Handling, Delete) — Verification Suite
 *
 * Run:
 *   TEST_DB_NAME=digital_library_test node tests/author-category-management.test.js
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
    const adminEmail = `acm_admin_${stamp}@gmail.com`;
    const userEmail = `acm_user_${stamp}@gmail.com`;
    const password = 'TestPassword123!';

    const createdUserIds = [];
    const createdBookIds = [];
    const createdAuthorIds = [];
    const createdCategoryIds = [];

    try {
        const admin = await createSyntheticAccount(baseUrl, adminEmail, password, 'ADMIN');
        const user = await createSyntheticAccount(baseUrl, userEmail, password, 'USER');
        createdUserIds.push(admin.userId, user.userId);
        assert('Admin & User accounts authenticated', Boolean(admin.cookieHeader && user.cookieHeader), true);

        // 1. Create genuinely new author & category
        const createAuth = await apiRequest(baseUrl, 'POST', '/api/authors', { name: `Ada Lovelace ${stamp}`, bio: 'Mathematician' }, admin);
        assert('Admin creates new author (201)', createAuth.status === 201, createAuth.status);
        const authorId = createAuth.data?.data?.author?.author_id;
        createdAuthorIds.push(authorId);

        const createCat = await apiRequest(baseUrl, 'POST', '/api/categories', { name: `  Computer Science ${stamp}  `, description: 'CS' }, admin);
        assert('Admin creates new category with trimmed name (201)', createCat.status === 201 && createCat.data?.data?.category?.name === `Computer Science ${stamp}`, createCat);
        const catId = createCat.data?.data?.category?.category_id;
        createdCategoryIds.push(catId);

        // 2. Reject duplicate active category (case & whitespace insensitive)
        const dupActive = await apiRequest(baseUrl, 'POST', '/api/categories', { name: `computer science ${stamp}` }, admin);
        assert(
            'Duplicate active category rejected (409 CATEGORY_ALREADY_EXISTS)',
            dupActive.status === 409 && dupActive.data?.code === 'CATEGORY_ALREADY_EXISTS',
            dupActive
        );

        // 3. Archive author & verify includeArchived=true vs default
        const archAuth = await apiRequest(baseUrl, 'PATCH', `/api/authors/${authorId}/archive`, null, admin);
        assert('Admin archives author (200)', archAuth.status === 200 && archAuth.data?.data?.author?.is_archived === 1, archAuth);

        const defaultAuthors = await apiRequest(baseUrl, 'GET', '/api/authors', null, admin);
        const adminAuthorsAll = await apiRequest(baseUrl, 'GET', '/api/authors?includeArchived=true', null, admin);
        const userAuthorsAll = await apiRequest(baseUrl, 'GET', '/api/authors?includeArchived=true', null, user);
        assert(
            'Archived author hidden from default list & non-admin, visible to admin with includeArchived=true',
            !defaultAuthors.data?.data?.authors?.some((a) => a.author_id === authorId) &&
            adminAuthorsAll.data?.data?.authors?.some((a) => a.author_id === authorId && a.is_archived === 1) &&
            !userAuthorsAll.data?.data?.authors?.some((a) => a.author_id === authorId),
            true
        );

        // 4. Restore author
        const restAuth = await apiRequest(baseUrl, 'PATCH', `/api/authors/${authorId}/restore`, null, admin);
        assert('Admin restores archived author (200)', restAuth.status === 200 && restAuth.data?.data?.author?.is_archived === 0, restAuth);

        // 5. Archive category & verify includeArchived=true vs default
        const archCat = await apiRequest(baseUrl, 'PATCH', `/api/categories/${catId}/archive`, null, admin);
        assert('Admin archives category (200)', archCat.status === 200 && archCat.data?.data?.category?.is_archived === 1, archCat);

        const defaultCats = await apiRequest(baseUrl, 'GET', '/api/categories', null, admin);
        const adminCatsAll = await apiRequest(baseUrl, 'GET', '/api/categories?includeArchived=true', null, admin);
        const userCatsAll = await apiRequest(baseUrl, 'GET', '/api/categories?includeArchived=true', null, user);
        assert(
            'Archived category hidden from default list & non-admin, visible to admin with includeArchived=true',
            !defaultCats.data?.data?.categories?.some((c) => c.category_id === catId) &&
            adminCatsAll.data?.data?.categories?.some((c) => c.category_id === catId && c.is_archived === 1) &&
            !userCatsAll.data?.data?.categories?.some((c) => c.category_id === catId),
            true
        );

        // 6. Creating category matching archived category returns CATEGORY_ARCHIVED_EXISTS
        const dupArchived = await apiRequest(baseUrl, 'POST', '/api/categories', { name: `COMPUTER SCIENCE ${stamp}` }, admin);
        assert(
            'Creating category matching archived record returns CATEGORY_ARCHIVED_EXISTS with archivedCategory',
            dupArchived.status === 409 &&
            dupArchived.data?.code === 'CATEGORY_ARCHIVED_EXISTS' &&
            dupArchived.data?.data?.archivedCategory?.category_id === catId,
            dupArchived
        );

        // 7. Restore category
        const restCat = await apiRequest(baseUrl, 'PATCH', `/api/categories/${catId}/restore`, null, admin);
        assert('Admin restores archived category (200)', restCat.status === 200 && restCat.data?.data?.category?.is_archived === 0, restCat);

        // 8. Unauthorized archive, restore, delete checks
        const unauthRestoreAuth = await apiRequest(baseUrl, 'PATCH', `/api/authors/${authorId}/restore`, null, user);
        const unauthRestoreCat = await apiRequest(baseUrl, 'PATCH', `/api/categories/${catId}/restore`, null, user);
        assert('Non-admin restore author & category rejected (403)', unauthRestoreAuth.status === 403 && unauthRestoreCat.status === 403, { unauthRestoreAuth: unauthRestoreAuth.status, unauthRestoreCat: unauthRestoreCat.status });

        // 9. Prevent deletion when associated with a book
        const [bRes] = await pool.query(`INSERT INTO books (owner_id, title, status) VALUES (?, ?, 'PUBLISHED')`, [admin.userId, `ACM Book ${stamp}`]);
        const bookId = bRes.insertId;
        createdBookIds.push(bookId);
        await pool.query('INSERT INTO book_authors (book_id, author_id) VALUES (?, ?)', [bookId, authorId]);
        await pool.query('INSERT INTO book_categories (book_id, category_id) VALUES (?, ?)', [bookId, catId]);

        const delUsedAuth = await apiRequest(baseUrl, 'DELETE', `/api/authors/${authorId}`, null, admin);
        const delUsedCat = await apiRequest(baseUrl, 'DELETE', `/api/categories/${catId}`, null, admin);
        assert('Deleting author & category with book associations blocked (409)', delUsedAuth.status === 409 && delUsedCat.status === 409, { auth: delUsedAuth.status, cat: delUsedCat.status });

        // 10. Delete unused category
        const unusedCat = await apiRequest(baseUrl, 'POST', '/api/categories', { name: `Temp Unused ${stamp}` }, admin);
        const unusedCatId = unusedCat.data?.data?.category?.category_id;
        createdCategoryIds.push(unusedCatId);
        const delUnusedCat = await apiRequest(baseUrl, 'DELETE', `/api/categories/${unusedCatId}`, null, admin);
        assert('Deleting unused category succeeds (200)', delUnusedCat.status === 200, delUnusedCat.status);

        // 11. Frontend contract checks
        const adminHtml = fs.readFileSync(path.resolve(__dirname, '../frontend/admin.html'), 'utf8');
        const adminCss = fs.readFileSync(path.resolve(__dirname, '../frontend/css/admin.css'), 'utf8');
        const adminJs = fs.readFileSync(path.resolve(__dirname, '../frontend/js/pages/admin.js'), 'utf8');

        assert(
            'admin.html has Active/Archived/All pills and search inputs for Authors & Categories',
            adminHtml.includes('id="authors-status-pills"') &&
            adminHtml.includes('id="authors-search"') &&
            adminHtml.includes('id="categories-status-pills"') &&
            adminHtml.includes('id="categories-search"'),
            true
        );
        assert(
            'admin.css configures horizontal compact action rows for Authors & Categories',
            adminCss.includes('#tab-authors .admin-action-group') &&
            adminCss.includes('#tab-categories .admin-action-group'),
            true
        );
        assert(
            'admin.js uses includeArchived=true, Restore actions, More menu, and CATEGORY_ARCHIVED_EXISTS restore prompt',
            adminJs.includes('/authors?includeArchived=true') &&
            adminJs.includes('/categories?includeArchived=true') &&
            adminJs.includes('restoreAuthor') &&
            adminJs.includes('restoreCategory') &&
            adminJs.includes('CATEGORY_ARCHIVED_EXISTS') &&
            adminJs.includes('createEntityMoreMenu'),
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

    console.log(`\n=== Author & Category Management Suite Result: ${passed} passed, ${failed} failed ===`);
    if (failed > 0) process.exit(1);
}

run().catch((err) => {
    console.error('[FATAL]', err);
    process.exit(1);
});
