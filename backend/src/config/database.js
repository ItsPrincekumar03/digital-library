'use strict';

const mysql = require('mysql2/promise');
const dbConfig = require('./db.config');

if (!dbConfig.database || typeof dbConfig.database !== 'string' || !dbConfig.database.trim()) {
    throw new Error('Database configuration error: DB_NAME must be set before the database pool is created.');
}

if (process.env.TEST_DB_NAME && process.env.TEST_DB_NAME !== dbConfig.database) {
    throw new Error(
        `Database isolation error: TEST_DB_NAME (${process.env.TEST_DB_NAME}) does not match DB_NAME (${dbConfig.database}).`
    );
}

const poolConfig = {
    host: dbConfig.host,
    port: dbConfig.port,
    user: dbConfig.user,
    password: dbConfig.password,
    database: dbConfig.database,
    waitForConnections: true,
    connectionLimit: dbConfig.connectionLimit || 10,
    queueLimit: 0,
    connectTimeout: dbConfig.connectTimeout || 15000,
};

if (dbConfig.ssl) {
    poolConfig.ssl = dbConfig.ssl;
}

const pool = mysql.createPool(poolConfig);

/**
 * Helper to pause execution with bounded delay.
 */
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Verify connectivity and confirm that MySQL selected the configured schema.
 * Supports transient connection retries (e.g. for waking sleeping free-tier databases).
 * The borrowed connection is released on both success and failure.
 */
async function testConnection(options = {}) {
    const maxRetries = Number.isInteger(options.retries) ? options.retries : 1;
    const retryDelayMs = Number.isInteger(options.delayMs) ? options.delayMs : 3000;

    let lastError = null;

    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
        let connection;
        try {
            connection = await pool.getConnection();
            await connection.ping();

            const [rows] = await connection.query('SELECT DATABASE() AS current_db');
            const currentDatabase = rows[0]?.current_db;

            if (currentDatabase !== dbConfig.database) {
                return {
                    success: false,
                    message: 'Database connection failed: selected database does not match DB_NAME.',
                    attempts: attempt,
                };
            }

            return {
                success: true,
                message: 'Database connected successfully.',
                attempts: attempt,
            };
        } catch (error) {
            lastError = error;
            if (attempt < maxRetries) {
                await sleep(retryDelayMs);
            }
        } finally {
            if (connection) connection.release();
        }
    }

    // Do not expose connection strings, usernames, hosts, or passwords in health output.
    return {
        success: false,
        message: 'Database connection failed.',
        error: lastError ? (lastError.code || 'DATABASE_CONNECTION_ERROR') : 'DATABASE_CONNECTION_ERROR',
        attempts: maxRetries,
    };
}

module.exports = { pool, testConnection };
