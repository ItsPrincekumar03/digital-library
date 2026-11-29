'use strict';

require('./env');

const fs = require('fs');
const path = require('path');

function parseSslConfig() {
    const isProduction = process.env.NODE_ENV === 'production';
    const sslMode = String(process.env.DB_SSL || '').toLowerCase().trim();

    // In production, TLS is enabled by default unless explicitly set to 'false' or 'disabled'.
    // In development/test, TLS is disabled by default unless explicitly requested.
    const shouldEnableSsl = sslMode === 'true' || sslMode === 'require' || (isProduction && sslMode !== 'false' && sslMode !== 'disabled');

    if (!shouldEnableSsl) {
        return undefined;
    }

    const sslOptions = {
        // Enforce TLS certificate verification by default
        rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false',
    };

    // Optional CA certificate path (e.g. for Enzonic or cloud provider custom CA)
    if (process.env.DB_SSL_CA_PATH) {
        const resolvedCa = path.resolve(process.env.DB_SSL_CA_PATH);
        if (fs.existsSync(resolvedCa)) {
            sslOptions.ca = fs.readFileSync(resolvedCa, 'utf8');
        }
    } else if (process.env.DB_SSL_CA) {
        sslOptions.ca = process.env.DB_SSL_CA;
    }

    return sslOptions;
}

// Central place for all DB-related config values.
module.exports = {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD !== undefined ? process.env.DB_PASSWORD : '',
    database: process.env.DB_NAME,
    ssl: parseSslConfig(),
    connectionLimit: Number(process.env.DB_CONNECTION_LIMIT) || 10,
    connectTimeout: Number(process.env.DB_CONNECT_TIMEOUT_MS) || 15000,
};
