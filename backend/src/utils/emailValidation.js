'use strict';

// Module 30.5.5.5 - Centralized Gmail-only email validation.
// All email validation for registration, login, and Google sign-in
// must go through this utility.

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Normalize and validate an email address.
 * Returns { valid: true, email: normalizedEmail } on success,
 * or { valid: false, error: string } on failure.
 */
function validateGmailEmail(rawEmail) {
    if (!rawEmail || typeof rawEmail !== 'string') {
        return { valid: false, error: 'Email is required.' };
    }

    const email = rawEmail.trim().toLowerCase();

    if (!email) {
        return { valid: false, error: 'Email is required.' };
    }

    if (!EMAIL_REGEX.test(email)) {
        return { valid: false, error: 'Invalid email format.' };
    }

    const parts = email.split('@');
    if (parts.length !== 2) {
        return { valid: false, error: 'Invalid email format.' };
    }

    const domain = parts[1];
    if (domain !== 'gmail.com') {
        return { valid: false, error: 'Please use a valid Gmail address ending in @gmail.com.' };
    }

    // Reject subdomain tricks like user@gmail.com.example.com
    // (already handled by regex requiring single @, but double-check)
    if (domain.split('.').length !== 2) {
        return { valid: false, error: 'Please use a valid Gmail address ending in @gmail.com.' };
    }

    return { valid: true, email };
}

/**
 * Check if an email domain is exactly gmail.com.
 */
function isGmailDomain(email) {
    if (!email || typeof email !== 'string') return false;
    const parts = email.trim().toLowerCase().split('@');
    return parts.length === 2 && parts[1] === 'gmail.com';
}

module.exports = { validateGmailEmail, isGmailDomain };
