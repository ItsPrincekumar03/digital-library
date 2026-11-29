-- Migration 025: Gmail-only authentication support
-- Adds email_verified column to users table.
-- Safe additive migration; preserves all existing users.
USE digital_library;

ALTER TABLE users
    ADD COLUMN email_verified TINYINT(1) NOT NULL DEFAULT 0 AFTER google_sub;

-- Mark existing users as verified (they were created before this policy)
UPDATE users SET email_verified = 1 WHERE email_verified = 0 AND password_hash IS NOT NULL;
