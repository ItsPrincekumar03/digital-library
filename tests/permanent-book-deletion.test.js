'use strict';

/**
 * Permanent Book Deletion — End-to-End Verification Suite
 *
 * Tests:
 * 1. Draft book permanent deletion (DB + chapters + metadata + files cleanup)
 * 2. Archived book permanent deletion (DB + files cleanup)
 * 3. Published book deletion rejection (409 Conflict)
 * 4. Non-admin deletion rejection (403 Forbidden) & unauthenticated (401)
 * 5. Invalid ID (400) & non-existent book (404)
 * 6. Protection of shared public files & unrelated private-library files
 * 7. Frontend UI & confirmation dialog contract checks
 *
 * Run:
 *   TEST_DB_NAME=digital_library_test node tests/permanent-book-deletion.test.js
 */

if (process.env.TEST_DB_NAME !== 'digital_library_test') {
    console.error('Test blocked: TEST_DB_NAME must equal digital_library_test.');
    process.exit(1);
}

process.env.DB_NAME = process.env.TEST_DB_NAME;

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const dbConfig = require('../backend/src/config/db.config');
if (dbConfig.database !== 'digital_library_test') {
    throw new Error(`Blocked: expected digital_library_test, got ${dbConfig.database}`);
}

const { pool } = require('../backend/src/config/database');
const app = require('../backend/src/app');
const {
    ensurePublicUploadDirectory,
    ensurePrivateUploadDirectory,
    resolvePublicPdfPath,
    resolvePublicProcessedPath,
    resolvePublicImagesDir,
    resolvePublicCoverPath,
    resolvePrivatePdfPath,
    buildPublicProcessedName,
    buildPublicImagesDirName,
    buildCoverFileName,
    fileExists,
    deleteFileIfExists,
    deleteDirectoryIfExists,
} = require('../backend/src/utils/fileStorage');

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
    const setCookies = typeof res.headers.getSetCookie === 'function'
        ? res.headers.getSetCookie()
        : [];
    const cookieHeader = setCookies.map((c) => c.split(';')[0]).join('; ');
    const text = await res.text();
    let json = null;
    try {
        json = JSON.parse(text);
    } catch {
        json = text;
    }
    return { status: res.status, data: json, cookieHeader };
}

async function createSyntheticAccount(baseUrl, email, password, roleName) {
    await apiRequest(baseUrl, 'POST', '/api/auth/register', {
        fullName: `Test ${roleName}`,
        email,
        password,
    });

    const [roleRows] = await pool.query('SELECT role_id FROM roles WHERE role_name = ? LIMIT 1', [roleName]);
    const roleId = roleRows[0]?.role_id;
    await pool.query(
        'UPDATE users SET role_id = ?, email_verified = 1, is_active = 1 WHERE email = ?',
        [roleId, email]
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
    const adminEmail = `del_admin_${stamp}@gmail.com`;
    const userEmail = `del_user_${stamp}@gmail.com`;
    const password = 'TestPassword123!';

    const createdUserIds = [];
    const createdBookIds = [];
    const createdPathsToCleanup = [];
    const createdDirsToCleanup = [];
    let createdAuthorId = null;
    let createdCategoryId = null;

    try {
        await ensurePublicUploadDirectory();
        await ensurePrivateUploadDirectory();

        const admin = await createSyntheticAccount(baseUrl, adminEmail, password, 'ADMIN');
        const normalUser = await createSyntheticAccount(baseUrl, userEmail, password, 'USER');
        createdUserIds.push(admin.userId, normalUser.userId);
        assert('Synthetic admin & user accounts created', Boolean(admin.cookieHeader && normalUser.cookieHeader), { admin: !!admin.cookieHeader, user: !!normalUser.cookieHeader });

        // Create an author and category to test relational cascade cleanup
        const [authorRes] = await pool.query('INSERT INTO authors (name) VALUES (?)', [`DeleteTestAuthor-${stamp}`]);
        createdAuthorId = authorRes.insertId;
        const [catRes] = await pool.query('INSERT INTO categories (name) VALUES (?)', [`DeleteTestCategory-${stamp}`]);
        createdCategoryId = catRes.insertId;

        // Helper to seed a book with managed public files
        async function seedBookWithFiles(title, status = 'DRAFT') {
            const uuid = crypto.randomUUID();
            const storedPdf = `${uuid}.pdf`;
            const processedName = buildPublicProcessedName(storedPdf);
            const imagesDir = buildPublicImagesDirName(storedPdf);
            const coverName = buildCoverFileName(storedPdf, '.png');

            const pdfPath = resolvePublicPdfPath(storedPdf);
            const processedPath = resolvePublicProcessedPath(processedName);
            const imagesDirPath = resolvePublicImagesDir(imagesDir);
            const coverPath = resolvePublicCoverPath(coverName);

            await fsp.writeFile(pdfPath, '%PDF-1.4\n%%EOF\n');
            await fsp.writeFile(processedPath, JSON.stringify({ pages: [{ pageNumber: 1, text: 'hello' }] }));
            await fsp.mkdir(imagesDirPath, { recursive: true });
            await fsp.writeFile(path.join(imagesDirPath, 'p1-1.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
            await fsp.writeFile(coverPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

            createdPathsToCleanup.push(pdfPath, processedPath, coverPath);
            createdDirsToCleanup.push(imagesDirPath);

            const [insertRes] = await pool.query(
                `INSERT INTO books (owner_id, title, description, cover_image, cover_path, pdf_original_name, pdf_stored_name, file_format, pdf_size, processed_content_path, status)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 'PDF', 16, ?, ?)`,
                [admin.userId, title, 'Test description', coverName, `/api/books/temp/cover`, 'sample.pdf', storedPdf, processedName, status]
            );
            const bookId = insertRes.insertId;
            createdBookIds.push(bookId);

            await pool.query('INSERT INTO book_authors (book_id, author_id) VALUES (?, ?)', [bookId, createdAuthorId]);
            await pool.query('INSERT INTO book_categories (book_id, category_id) VALUES (?, ?)', [bookId, createdCategoryId]);
            await pool.query(
                'INSERT INTO chapters (book_id, chapter_number, title, content, status) VALUES (?, 1, ?, ?, ?)',
                [bookId, 'Chapter 1', 'Body', status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT']
            );

            return { bookId, storedPdf, pdfPath, processedPath, imagesDirPath, coverName, coverPath };
        }

        // 1. Draft book permanent deletion
        const draftBook = await seedBookWithFiles(`Draft Book ${stamp}`, 'DRAFT');

        // Unauthenticated & non-admin checks before deleting
        const unauthRes = await apiRequest(baseUrl, 'DELETE', `/api/books/${draftBook.bookId}`);
        assert('Unauthenticated DELETE /api/books/:id rejected (401)', unauthRes.status === 401, unauthRes.status);

        const nonAdminRes = await apiRequest(baseUrl, 'DELETE', `/api/books/${draftBook.bookId}`, null, normalUser);
        assert('Non-admin USER DELETE /api/books/:id rejected (403)', nonAdminRes.status === 403, nonAdminRes.status);

        const badIdRes = await apiRequest(baseUrl, 'DELETE', '/api/books/not-an-id', null, admin);
        assert('Invalid book ID rejected (400)', badIdRes.status === 400, badIdRes.status);

        const missingRes = await apiRequest(baseUrl, 'DELETE', '/api/books/999999999', null, admin);
        assert('Non-existent book returns 404', missingRes.status === 404, missingRes.status);

        const delDraftRes = await apiRequest(baseUrl, 'DELETE', `/api/books/${draftBook.bookId}`, null, admin);
        assert('Admin deletes DRAFT book (200)', delDraftRes.status === 200 && delDraftRes.data?.success === true, delDraftRes);

        const [draftRows] = await pool.query('SELECT book_id FROM books WHERE book_id = ?', [draftBook.bookId]);
        const [draftChapters] = await pool.query('SELECT chapter_id FROM chapters WHERE book_id = ?', [draftBook.bookId]);
        const [draftAuthors] = await pool.query('SELECT book_id FROM book_authors WHERE book_id = ?', [draftBook.bookId]);
        const [draftCats] = await pool.query('SELECT book_id FROM book_categories WHERE book_id = ?', [draftBook.bookId]);
        assert(
            'Draft book & cascading DB records removed',
            draftRows.length === 0 && draftChapters.length === 0 && draftAuthors.length === 0 && draftCats.length === 0,
            { draftRows: draftRows.length, draftChapters: draftChapters.length, draftAuthors: draftAuthors.length, draftCats: draftCats.length }
        );
        assert(
            'Draft book associated files & images dir removed from disk',
            !(await fileExists(draftBook.pdfPath)) &&
            !(await fileExists(draftBook.processedPath)) &&
            !(await fileExists(draftBook.coverPath)) &&
            !(await fileExists(draftBook.imagesDirPath)),
            'Some draft files still exist'
        );

        // 2. Archived book permanent deletion
        const archivedBook = await seedBookWithFiles(`Archived Book ${stamp}`, 'ARCHIVED');
        const delArchivedRes = await apiRequest(baseUrl, 'DELETE', `/api/books/${archivedBook.bookId}`, null, admin);
        assert('Admin deletes ARCHIVED book (200)', delArchivedRes.status === 200 && delArchivedRes.data?.success === true, delArchivedRes);

        const [archivedRows] = await pool.query('SELECT book_id FROM books WHERE book_id = ?', [archivedBook.bookId]);
        assert('Archived book removed from DB', archivedRows.length === 0, archivedRows.length);
        assert(
            'Archived book associated files removed from disk',
            !(await fileExists(archivedBook.pdfPath)) &&
            !(await fileExists(archivedBook.processedPath)) &&
            !(await fileExists(archivedBook.coverPath)) &&
            !(await fileExists(archivedBook.imagesDirPath)),
            'Some archived files still exist'
        );

        // 3. Published book deletion rejection
        const pubBook = await seedBookWithFiles(`Published Book ${stamp}`, 'PUBLISHED');
        const delPubRes = await apiRequest(baseUrl, 'DELETE', `/api/books/${pubBook.bookId}`, null, admin);
        assert('Published book deletion rejected (409)', delPubRes.status === 409, delPubRes);

        const [pubRows] = await pool.query('SELECT book_id, status FROM books WHERE book_id = ?', [pubBook.bookId]);
        assert(
            'Published book & its files remain intact after rejected delete',
            pubRows.length === 1 && pubRows[0].status === 'PUBLISHED' && (await fileExists(pubBook.pdfPath)),
            pubRows
        );

        // 4. Shared file protection & private library protection
        const sharedUuid = crypto.randomUUID();
        const sharedPdfName = `${sharedUuid}.pdf`;
        const sharedCoverName = `cover-${sharedUuid}.png`;
        const sharedPdfPath = resolvePublicPdfPath(sharedPdfName);
        const sharedCoverPath = resolvePublicCoverPath(sharedCoverName);
        await fsp.writeFile(sharedPdfPath, '%PDF-1.4\n%%EOF\n');
        await fsp.writeFile(sharedCoverPath, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
        createdPathsToCleanup.push(sharedPdfPath, sharedCoverPath);

        const [b1] = await pool.query(
            `INSERT INTO books (owner_id, title, pdf_stored_name, cover_image, status) VALUES (?, ?, ?, ?, 'DRAFT')`,
            [admin.userId, `Shared A ${stamp}`, sharedPdfName, sharedCoverName]
        );
        const [b2] = await pool.query(
            `INSERT INTO books (owner_id, title, pdf_stored_name, cover_image, status) VALUES (?, ?, ?, ?, 'PUBLISHED')`,
            [admin.userId, `Shared B ${stamp}`, sharedPdfName, sharedCoverName]
        );
        createdBookIds.push(b1.insertId, b2.insertId);

        // Also create an unrelated private library file in uploads/private
        const privateFileName = `${crypto.randomUUID()}.pdf`;
        const privateFilePath = resolvePrivatePdfPath(privateFileName);
        await fsp.writeFile(privateFilePath, '%PDF-1.4\n%%EOF\n');
        createdPathsToCleanup.push(privateFilePath);

        const delSharedARes = await apiRequest(baseUrl, 'DELETE', `/api/books/${b1.insertId}`, null, admin);
        assert('Deleting book A with shared file succeeds (200)', delSharedARes.status === 200, delSharedARes);
        assert(
            'Shared public PDF & cover preserved while book B still references them',
            (await fileExists(sharedPdfPath)) && (await fileExists(sharedCoverPath)),
            { pdf: await fileExists(sharedPdfPath), cover: await fileExists(sharedCoverPath) }
        );
        assert(
            'Unrelated private-library file preserved',
            await fileExists(privateFilePath),
            await fileExists(privateFilePath)
        );

        // 5. Frontend UI & confirmation dialog contract verification
        const adminHtml = fs.readFileSync(path.resolve(__dirname, '../frontend/admin.html'), 'utf8');
        const adminJs = fs.readFileSync(path.resolve(__dirname, '../frontend/js/pages/admin.js'), 'utf8');
        assert(
            'admin.html contains typed DELETE confirmation input wrapper',
            adminHtml.includes('id="admin-confirm-input-wrap"') && adminHtml.includes('id="admin-confirm-input"'),
            true
        );
        assert(
            'admin.js wires Delete Permanently in More menu for DRAFT/ARCHIVED and requires DELETE confirmation',
            adminJs.includes('Delete Permanently') &&
            adminJs.includes('requiredText: "DELETE"') &&
            adminJs.includes('api.delete('),
            true
        );
    } finally {
        for (const bid of createdBookIds) {
            await pool.query('DELETE FROM books WHERE book_id = ?', [bid]).catch(() => {});
        }
        if (createdAuthorId) {
            await pool.query('DELETE FROM authors WHERE author_id = ?', [createdAuthorId]).catch(() => {});
        }
        if (createdCategoryId) {
            await pool.query('DELETE FROM categories WHERE category_id = ?', [createdCategoryId]).catch(() => {});
        }
        for (const uid of createdUserIds) {
            await pool.query('DELETE FROM auth_events WHERE user_id = ?', [uid]).catch(() => {});
            await pool.query('DELETE FROM users WHERE user_id = ?', [uid]).catch(() => {});
        }
        for (const p of createdPathsToCleanup) {
            await deleteFileIfExists(p).catch(() => {});
        }
        for (const d of createdDirsToCleanup) {
            await deleteDirectoryIfExists(d).catch(() => {});
        }
        await pool.end().catch(() => {});
        await new Promise((resolve) => server.close(resolve));
    }

    console.log(`\n=== Permanent Book Deletion Suite Result: ${passed} passed, ${failed} failed ===`);
    if (failed > 0) process.exit(1);
}

run().catch((err) => {
    console.error('[FATAL]', err);
    process.exit(1);
});
