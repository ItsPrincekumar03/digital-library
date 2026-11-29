'use strict';

/**
 * Module 30.2 - Configurable Storage Root & Persistence Verification.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const os = require('os');

const { LocalStorageAdapter } = require('../backend/src/utils/storageAdapter');
const fileStorage = require('../backend/src/utils/fileStorage');

async function testStorageRoot() {
    console.log('=== Starting Storage Root & Persistence Verification ===\n');

    // 1. Verify default storage root
    delete process.env.STORAGE_ROOT;
    const defaultRoot = fileStorage.getStorageRoot();
    console.log('[PASS] Default storage root resolved:', defaultRoot);
    assert.strictEqual(path.basename(defaultRoot), 'uploads');

    // 2. Set custom isolated temporary storage root (mimicking Enzonic persistent volume)
    const customTempDir = path.join(os.tmpdir(), `dl_storage_test_${Date.now()}`);
    process.env.STORAGE_ROOT = customTempDir;

    const customRoot = fileStorage.getStorageRoot();
    console.log('[PASS] Custom storage root resolved:', customRoot);
    assert.strictEqual(customRoot, path.resolve(customTempDir));

    const privateDir = fileStorage.getPrivateUploadDirectory();
    const publicDir = fileStorage.getPublicUploadDirectory();
    assert.strictEqual(privateDir, path.join(customRoot, 'private'));
    assert.strictEqual(publicDir, path.join(customRoot, 'public'));

    // 3. Ensure directories are created
    await fileStorage.ensurePrivateUploadDirectory();
    await fileStorage.ensurePublicUploadDirectory();
    assert.strictEqual(fs.existsSync(privateDir), true);
    assert.strictEqual(fs.existsSync(publicDir), true);
    console.log('[PASS] Created isolated private and public storage directories.');

    // 4. Test LocalStorageAdapter with custom storage root
    const adapter = new LocalStorageAdapter();
    assert.strictEqual(adapter.baseDirectory, customRoot);

    const testPdfName = 'synthetic_test_doc.pdf';
    const testData = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
    await adapter.save(testPdfName, testData);

    const exists = await adapter.exists(testPdfName);
    assert.strictEqual(exists, true);
    console.log('[PASS] Synthetic PDF saved and verified via LocalStorageAdapter.');

    const readBack = await adapter.read(testPdfName);
    assert.strictEqual(readBack.toString(), testData.toString());
    console.log('[PASS] Synthetic PDF read back successfully with matching bytes.');

    // 5. Test path traversal prevention
    try {
        await adapter.save('../malicious.txt', Buffer.from('escape'));
        assert.fail('Should have thrown path escape error');
    } catch (err) {
        assert.strictEqual(err.message, 'Path escapes storage directory.');
        console.log('[PASS] Path traversal attempt blocked cleanly.');
    }

    // 6. Test persistence across process/adapter recreation
    const newAdapter = new LocalStorageAdapter(customRoot);
    const stillExists = await newAdapter.exists(testPdfName);
    assert.strictEqual(stillExists, true);
    console.log('[PASS] Storage persists across adapter instance re-initialization.');

    // Cleanup
    await fs.promises.rm(customTempDir, { recursive: true, force: true });
    delete process.env.STORAGE_ROOT;
    console.log('[PASS] Temporary storage directory cleaned up.');

    console.log('\n=== Storage Root Verification Complete: All Checks Passed ===');
}

testStorageRoot().catch((err) => {
    console.error('Fatal storage test error:', err);
    process.exit(1);
});
