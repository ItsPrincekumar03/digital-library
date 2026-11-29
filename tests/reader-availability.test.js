const http = require('http');
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');

process.env.NODE_ENV = 'test';
process.env.TEST_DB_NAME = 'digital_library_test';
process.env.DB_NAME = 'digital_library_test';

const { pool } = require('../backend/src/config/database');
const app = require('../backend/src/app');

async function run() {
    console.log('=== Starting Reader Availability in-process test ===');
    const server = http.createServer(app);
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    const BASE_URL = `http://127.0.0.1:${port}`;

    let passed = 0;
    let failed = 0;

    function assert(description, condition, actual) {
        if (condition) {
            console.log(`[PASS] ${description}`);
            passed++;
        } else {
            console.error(`[FAIL] ${description} -> got:`, actual);
            failed++;
        }
    }

    class Jar {
        constructor() {
            this.cookies = new Map();
        }
        getCookieHeader() {
            return Array.from(this.cookies.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
        }
        updateFromHeaders(headers) {
            const raw = headers.getSetCookie ? headers.getSetCookie() : [headers.get('set-cookie')].filter(Boolean);
            for (const item of raw) {
                if (!item) continue;
                const [pair] = item.split(';');
                const [k, ...v] = pair.split('=');
                if (k && v) {
                    this.cookies.set(k.trim(), v.join('=').trim());
                }
            }
        }
        getCsrfToken() {
            return this.cookies.get('csrf_token') || '';
        }
    }

    async function request(method, urlPath, { jar, body = null } = {}) {
        const headers = { Origin: 'http://localhost:3000' };
        if (jar) {
            const cookieStr = jar.getCookieHeader();
            if (cookieStr) headers['Cookie'] = cookieStr;
            const csrf = jar.getCsrfToken();
            if (csrf && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase())) {
                headers['X-CSRF-Token'] = csrf;
            }
        }
        let reqBody = null;
        if (body) {
            headers['Content-Type'] = 'application/json';
            reqBody = JSON.stringify(body);
        }
        const res = await fetch(`${BASE_URL}${urlPath}`, {
            method,
            headers,
            body: reqBody,
        });
        if (jar) {
            jar.updateFromHeaders(res.headers);
        }
        let json = null;
        try {
            json = await res.json();
        } catch {
            json = null;
        }
        return { status: res.status, json };
    }

    let draftBookId = null;
    let emptyBookId = null;
    let chBookId = null;
    const stamp = Date.now();
    const userEmail = `reader_test_${stamp}@gmail.com`;
    const adminEmail = `reader_admin_${stamp}@gmail.com`;
    const pass = 'ReaderTest!Pass123';

    let corruptFilePath = null;

    try {
        const jarAdmin = new Jar();
        const jarUser = new Jar();

        // Register & activate admin
        await request('POST', '/api/auth/register', {
            jar: jarAdmin,
            body: { fullName: 'Reader Admin', email: adminEmail, password: pass }
        });
        await pool.query(
            "UPDATE users SET email_verified = 1, role_id = (SELECT role_id FROM roles WHERE role_name = 'admin' LIMIT 1) WHERE email = ?",
            [adminEmail]
        );
        const adminLogin = await request('POST', '/api/auth/login', {
            jar: jarAdmin,
            body: { email: adminEmail, password: pass }
        });
        assert('Admin login succeeds (200)', adminLogin.status === 200, adminLogin.status);

        // Register & activate reader user
        await request('POST', '/api/auth/register', {
            jar: jarUser,
            body: { fullName: 'Reader Tester', email: userEmail, password: pass }
        });
        await pool.query('UPDATE users SET email_verified = 1 WHERE email = ?', [userEmail]);
        const userLogin = await request('POST', '/api/auth/login', {
            jar: jarUser,
            body: { email: userEmail, password: pass }
        });
        assert('Test user login succeeds (200)', userLogin.status === 200, userLogin.status);

        // Condition 1: Book does not exist (BOOK_NOT_FOUND)
        const notFoundRes = await request('GET', '/api/books/99999999/document', { jar: jarUser });
        assert('Book does not exist returns 404', notFoundRes.status === 404, notFoundRes.status);
        assert('Book does not exist has code BOOK_NOT_FOUND', notFoundRes.json?.code === 'BOOK_NOT_FOUND', notFoundRes.json?.code);
        assert('Book does not exist message is accurate', notFoundRes.json?.message === 'This book does not exist.', notFoundRes.json?.message);

        // Condition 2: Book is not published (BOOK_NOT_PUBLISHED)
        const createDraft = await request('POST', '/api/books', {
            jar: jarAdmin,
            body: { title: `Draft Book ${stamp}`, description: 'Draft description' },
        });
        draftBookId = createDraft.json?.data?.book?.book_id;
        assert('Admin created draft book', !!draftBookId, createDraft.json);

        const draftRes = await request('GET', `/api/books/${draftBookId}/document`, { jar: jarUser });
        assert('Draft book returns 404 for normal user', draftRes.status === 404, draftRes.status);
        assert('Draft book has code BOOK_NOT_PUBLISHED', draftRes.json?.code === 'BOOK_NOT_PUBLISHED', draftRes.json?.code);
        assert('Draft book message is accurate', draftRes.json?.message === 'This book is not published.', draftRes.json?.message);

        // Condition 3: Book has no readable content (NO_READABLE_CONTENT)
        const createEmpty = await request('POST', '/api/books', {
            jar: jarAdmin,
            body: { title: `Empty Book ${stamp}`, description: 'Empty book' },
        });
        emptyBookId = createEmpty.json?.data?.book?.book_id;
        assert('Admin created empty book', !!emptyBookId, createEmpty.json);

        // Publish the empty book
        await request('PATCH', `/api/books/${emptyBookId}/publish`, { jar: jarAdmin });
        const emptyDocRes = await request('GET', `/api/books/${emptyBookId}/document`, { jar: jarUser });
        assert('Empty published book returns 404', emptyDocRes.status === 404, emptyDocRes.status);
        assert('Empty published book has code NO_READABLE_CONTENT', emptyDocRes.json?.code === 'NO_READABLE_CONTENT', emptyDocRes.json?.code);
        assert('Empty published book message is accurate', emptyDocRes.json?.message === 'This book has no readable content yet.' || emptyDocRes.json?.message === 'This book has no readable content.', emptyDocRes.json?.message);

        // Condition 4: Missing processed content file (CONTENT_FILE_MISSING)
        await pool.query('UPDATE books SET processed_content_path = ? WHERE book_id = ?', [
            `non-existent-${stamp}.processed.json`,
            emptyBookId,
        ]);
        const missingRes = await request('GET', `/api/books/${emptyBookId}/document`, { jar: jarUser });
        assert('Missing content file returns 404', missingRes.status === 404, missingRes.status);
        assert('Missing content file has code CONTENT_FILE_MISSING', missingRes.json?.code === 'CONTENT_FILE_MISSING', missingRes.json?.code);
        assert('Missing content file message is accurate', missingRes.json?.message === 'The book content file is missing.' || missingRes.json?.message === 'Readable content file is missing.', missingRes.json?.message);

        // Condition 5: Corrupted processed content file (CONTENT_PROCESSING_FAILED)
        const publicDir = path.resolve(__dirname, '../uploads/public');
        await fs.mkdir(publicDir, { recursive: true });
        const corruptFileName = `corrupted-${stamp}.processed.json`;
        corruptFilePath = path.join(publicDir, corruptFileName);
        await fs.writeFile(corruptFilePath, '{ invalid json content !!!', 'utf-8');

        await pool.query('UPDATE books SET processed_content_path = ? WHERE book_id = ?', [
            corruptFileName,
            emptyBookId,
        ]);
        const corruptRes = await request('GET', `/api/books/${emptyBookId}/document`, { jar: jarUser });
        assert('Corrupted content file returns 500', corruptRes.status === 500, corruptRes.status);
        assert('Corrupted content file has code CONTENT_PROCESSING_FAILED', corruptRes.json?.code === 'CONTENT_PROCESSING_FAILED', corruptRes.json?.code);
        assert('Corrupted content file message is accurate', corruptRes.json?.message === 'Content-processing failed for this book.', corruptRes.json?.message);

        // Condition 6: Book with chapters (1 published, 1 draft)
        const createChBook = await request('POST', '/api/books', {
            jar: jarAdmin,
            body: { title: `Chapter Book ${stamp}`, description: 'Chapters book' },
        });
        chBookId = createChBook.json?.data?.book?.book_id;

        const ch1Res = await request('POST', `/api/books/${chBookId}/chapters`, {
            jar: jarAdmin,
            body: { chapterNumber: 1, title: 'Ch1', content: 'public text' },
        });
        const ch1Id = ch1Res.json?.data?.chapter?.chapter_id;
        await request('PATCH', `/api/chapters/${ch1Id}/publish`, { jar: jarAdmin });

        await request('POST', `/api/books/${chBookId}/chapters`, {
            jar: jarAdmin,
            body: { chapterNumber: 2, title: 'Ch2 draft', content: 'draft text' },
        });

        await request('PATCH', `/api/books/${chBookId}/publish`, { jar: jarAdmin });

        const book2DocRes = await request('GET', `/api/books/${chBookId}/document`, { jar: jarUser });
        assert('Book 2 (chapter-based) document returns 200', book2DocRes.status === 200, book2DocRes.status);
        const doc = book2DocRes.json?.data?.document;
        assert('Document version is 1', doc?.version === 1, doc?.version);
        assert('Document source is chapters', doc?.source === 'chapters', doc?.source);
        assert('Document has 1 readable page (only published chapter 1)', doc?.pages?.length === 1, doc?.pages?.length);
        assert('Page 1 has heading block for Chapter 1', doc?.pages?.[0]?.blocks?.[0]?.kind === 'heading', doc?.pages?.[0]?.blocks?.[0]);
        assert('Page 1 heading text is Chapter 1: Ch1', doc?.pages?.[0]?.blocks?.[0]?.text === 'Chapter 1: Ch1', doc?.pages?.[0]?.blocks?.[0]?.text);
        assert('Page 1 has paragraph block', doc?.pages?.[0]?.blocks?.[1]?.kind === 'paragraph', doc?.pages?.[0]?.blocks?.[1]);
        assert('Page 1 paragraph text matches', doc?.pages?.[0]?.blocks?.[1]?.text === 'public text', doc?.pages?.[0]?.blocks?.[1]?.text);

        const book2AdminDoc = await request('GET', `/api/books/${chBookId}/document`, { jar: jarAdmin });
        assert('Admin can view book 2 document (200)', book2AdminDoc.status === 200, book2AdminDoc.status);
        assert('Admin sees both chapters (2 pages)', book2AdminDoc.json?.data?.document?.pages?.length === 2, book2AdminDoc.json?.data?.document?.pages?.length);

    } finally {
        if (corruptFilePath) {
            try { await fs.unlink(corruptFilePath); } catch {}
        }
        const bookIds = [draftBookId, emptyBookId, chBookId].filter(Number.isInteger);
        if (bookIds.length > 0) {
            await pool.query(`DELETE FROM books WHERE book_id IN (${bookIds.map(() => '?').join(',')})`, bookIds);
        }
        await pool.query('DELETE FROM users WHERE email IN (?, ?)', [userEmail, adminEmail]);
        server.close();
        await pool.end();
    }

    console.log(`\n=== Reader Availability Completed: ${passed} passed, ${failed} failed ===`);
    if (failed > 0) process.exit(1);
}

run().catch(err => {
    console.error('Fatal reader test error:', err);
    process.exit(1);
});