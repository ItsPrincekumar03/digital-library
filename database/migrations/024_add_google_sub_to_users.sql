-- Migration 024: Google Sign-In support
-- Adds google_sub column to users table for Google account linking.
-- Safe additive migration; preserves all existing users.
-- password_hash becomes nullable for Google-only accounts.

-- Ensure google_sub column exists
SET @exist := (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'users'
      AND COLUMN_NAME = 'google_sub'
);
SET @sqlstmt := IF(@exist = 0,
    'ALTER TABLE users ADD COLUMN google_sub VARCHAR(255) NULL AFTER password_hash',
    'SELECT \"google_sub column already exists\"'
);
PREPARE stmt FROM @sqlstmt;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Ensure uq_users_google_sub unique index exists
SET @exist := (
    SELECT COUNT(*)
    FROM information_schema.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'users'
      AND INDEX_NAME = 'uq_users_google_sub'
);
SET @sqlstmt := IF(@exist = 0,
    'CREATE UNIQUE INDEX uq_users_google_sub ON users (google_sub)',
    'SELECT \"uq_users_google_sub index already exists\"'
);
PREPARE stmt FROM @sqlstmt;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- Allow NULL password_hash for Google-only accounts
ALTER TABLE users
    MODIFY COLUMN password_hash VARCHAR(255) NULL;