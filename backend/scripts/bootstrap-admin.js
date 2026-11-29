'use strict';

/**
 * Module 30.4 - Secure Production Initial Admin Bootstrapper.
 *
 * Safely provisions the initial production administrator without hardcoded passwords.
 * Reads configuration strictly from environment variables:
 *   - ADMIN_EMAIL (required, valid email)
 *   - ADMIN_PASSWORD (required, minimum 8 characters)
 *   - ADMIN_FULL_NAME (optional, defaults to "System Administrator")
 *
 * Refuses to run if an ADMIN user already exists.
 * Never logs the password or secrets.
 *
 * Usage:
 *   ADMIN_EMAIL=admin@yourdomain.com ADMIN_PASSWORD=YourSecurePass123 node backend/scripts/bootstrap-admin.js
 */

const bcrypt = require('bcrypt');
const path = require('path');
const mysql = require('mysql2/promise');

require(path.resolve(__dirname, '..', 'src', 'config', 'env'));
const dbConfig = require(path.resolve(__dirname, '..', 'src', 'config', 'db.config'));

async function bootstrapAdmin() {
    console.log('=== Digital Library Production Admin Bootstrap ===\n');

    const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
    const password = String(process.env.ADMIN_PASSWORD || '');
    const fullName = String(process.env.ADMIN_FULL_NAME || 'System Administrator').trim();

    if (!email || !email.includes('@')) {
        console.error('[BOOTSTRAP ERROR] ADMIN_EMAIL must be a valid email address.');
        process.exit(1);
    }

    // Gmail-only enforcement
    const { validateGmailEmail } = require(path.resolve(__dirname, '..', 'src', 'utils', 'emailValidation'));
    const emailValidation = validateGmailEmail(email);
    if (!emailValidation.valid) {
        console.error('[BOOTSTRAP ERROR] ' + emailValidation.error);
        process.exit(1);
    }

    if (!password || password.length < 8) {
        console.error('[BOOTSTRAP ERROR] ADMIN_PASSWORD must be at least 8 characters long.');
        process.exit(1);
    }

    const poolConfig = {
        host: dbConfig.host,
        port: dbConfig.port,
        user: dbConfig.user,
        password: dbConfig.password,
        database: dbConfig.database,
        connectTimeout: 15000,
    };

    if (dbConfig.ssl) {
        poolConfig.ssl = dbConfig.ssl;
    }

    const connection = await mysql.createConnection(poolConfig);

    try {
        // 1. Look up ADMIN role
        const [roles] = await connection.query(
            'SELECT role_id FROM roles WHERE role_name = "ADMIN" LIMIT 1'
        );

        if (!roles.length) {
            console.error('[BOOTSTRAP ERROR] ADMIN role does not exist. Ensure database schema is initialized.');
            process.exit(1);
        }

        const adminRoleId = roles[0].role_id;

        // 2. Check if an ADMIN already exists
        const [existingAdmins] = await connection.query(
            'SELECT user_id, email FROM users WHERE role_id = ? LIMIT 1',
            [adminRoleId]
        );

        if (existingAdmins.length > 0) {
            console.log(`[BOOTSTRAP NOTICE] An administrator account already exists (${existingAdmins[0].email}). Refusing to create duplicate.`);
            process.exit(0);
        }

        // 3. Hash password using bcrypt (10 rounds)
        const passwordHash = await bcrypt.hash(password, 10);

        // 4. Insert new administrator
        const [result] = await connection.query(
            `INSERT INTO users (role_id, full_name, email, password_hash, email_verified, is_active)
             VALUES (?, ?, ?, ?, 1, 1)`,
            [adminRoleId, fullName, email, passwordHash]
        );

        console.log(`[BOOTSTRAP SUCCESS] Initial administrator account created successfully!`);
        console.log(`  User ID: ${result.insertId}`);
        console.log(`  Email:   ${email}`);
        console.log(`  Name:    ${fullName}`);
        console.log(`  Role:    ADMIN`);
        console.log(`\nNote: The password has been securely hashed. No secrets were recorded in logs.`);
    } finally {
        await connection.end();
    }
}

if (require.main === module) {
    bootstrapAdmin().catch((err) => {
        console.error('[BOOTSTRAP FATAL ERROR]', err.message);
        process.exit(1);
    });
}

module.exports = { bootstrapAdmin };
