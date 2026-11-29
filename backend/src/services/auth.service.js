const bcrypt = require('bcrypt');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const jwtConfig = require('../config/jwt.config');
const userRepository = require('../repositories/user.repository');
const { validateGmailEmail } = require('../utils/emailValidation');
const { pool } = require('../config/database');

const SALT_ROUNDS = 10;

// Email verification token management (Module 30.5.5.7)
async function createVerificationToken(userId) {
    // Invalidate outstanding tokens
    await pool.query(
        'UPDATE email_verification_tokens SET used_at = NOW() WHERE user_id = ? AND used_at IS NULL',
        [userId]
    );

    // Cryptographically secure token
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

    // 24-hour expiration
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await pool.query(
        'INSERT INTO email_verification_tokens (user_id, token_hash, expires_at) VALUES (?, ?, ?)',
        [userId, tokenHash, expiresAt]
    );

    return rawToken;
}

async function verifyEmailToken(rawToken) {
    if (!rawToken || typeof rawToken !== 'string') {
        return null;
    }

    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

    const [rows] = await pool.query(
        'SELECT * FROM email_verification_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > NOW() LIMIT 1',
        [tokenHash]
    );

    if (!rows.length) {
        return null;
    }

    const tokenRecord = rows[0];

    // Mark token as used
    await pool.query(
        'UPDATE email_verification_tokens SET used_at = NOW() WHERE token_id = ?',
        [tokenRecord.token_id]
    );

    // Mark user as verified
    await pool.query(
        'UPDATE users SET email_verified = 1, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?',
        [tokenRecord.user_id]
    );

    return tokenRecord.user_id;
}

async function register({ fullName, email, password }) {
    const validation = validateGmailEmail(email);
    if (!validation.valid) {
        const err = new Error(validation.error);
        err.status = 400;
        throw err;
    }

    const normalizedEmail = validation.email;

    const existing = await userRepository.findByEmail(normalizedEmail);
    if (existing) {
        const err = new Error('An account with this email already exists.');
        err.status = 409;
        throw err;
    }

    const defaultRoleId = await userRepository.findRoleIdByName('USER');
    if (!defaultRoleId) {
        const err = new Error('Default USER role is not configured.');
        err.status = 500;
        throw err;
    }

    const passwordHash = await bcrypt.hash(password, SALT_ROUNDS);
    const userId = await userRepository.createUser({
        fullName,
        email: normalizedEmail,
        passwordHash,
        roleId: defaultRoleId,
    });

    const verificationToken = await createVerificationToken(userId);
    const user = await userRepository.findById(userId);

    // Send verification email (if SMTP is configured)
    const emailService = require('../utils/emailService');
    if (emailService.isEmailServiceConfigured()) {
        try {
            await emailService.sendVerificationEmail({
                to: normalizedEmail,
                token: verificationToken,
                fullName: user.full_name,
            });
        } catch (mailErr) {
            console.error('[AUTH SERVICE REGISTER] Non-fatal mail error:', mailErr.message);
        }
    }

    return { user, verificationToken };
}

async function login({ email, password }) {
    const validation = validateGmailEmail(email);
    if (!validation.valid) {
        const err = new Error(validation.error);
        err.status = 400;
        throw err;
    }

    const normalizedEmail = validation.email;
    const user = await userRepository.findByEmail(normalizedEmail);

    const invalidCredentialsError = () => {
        const err = new Error('Invalid email or password.');
        err.status = 401;
        return err;
    };

    if (!user) throw invalidCredentialsError();
    if (!user.is_active) {
        const err = new Error('This account has been disabled.');
        err.status = 403;
        throw err;
    }

    // Require email verification
    if (!user.email_verified) {
        const err = new Error('Please verify your Gmail address before logging in.');
        err.status = 403;
        throw err;
    }

    // Google-only accounts do not have a password_hash set
    if (!user.password_hash) {
        throw invalidCredentialsError();
    }

    const passwordMatches = await bcrypt.compare(password, user.password_hash);
    if (!passwordMatches) throw invalidCredentialsError();

    const safeUser = await userRepository.findById(user.user_id);

    const token = jwt.sign(
        {
            userId: user.user_id,
            role: safeUser.role_name,
            token_type: 'access',
            jti: crypto.randomUUID(),
        },
        jwtConfig.secret,
        { expiresIn: jwtConfig.expiresIn }
    );

    return { user: safeUser, token };
}

async function loginWithGoogle({ googleSub, email, fullName, hd }) {
    if (!googleSub || typeof googleSub !== 'string') {
        const err = new Error('Google subject identifier is missing.');
        err.status = 400;
        throw err;
    }

    if (!email || typeof email !== 'string') {
        const err = new Error('Google email is missing.');
        err.status = 400;
        throw err;
    }

    const validation = validateGmailEmail(email);
    if (!validation.valid) {
        const err = new Error(validation.error);
        err.status = 403;
        throw err;
    }

    const normalizedEmail = validation.email;

    // 1. Try to find by google_sub first
    let user = await userRepository.findByGoogleSub(googleSub);

    if (user) {
        if (!user.is_active) {
            const err = new Error('This account has been disabled.');
            err.status = 403;
            throw err;
        }
        const safeUser = await userRepository.findById(user.user_id);
        const token = jwt.sign(
            {
                userId: user.user_id,
                role: safeUser.role_name,
                token_type: 'access',
                jti: crypto.randomUUID(),
            },
            jwtConfig.secret,
            { expiresIn: jwtConfig.expiresIn }
        );
        return { user: safeUser, token };
    }

    // 2. Check if email already exists (account linking)
    const existingByEmail = await userRepository.findByEmail(normalizedEmail);
    if (existingByEmail) {
        const isGmail = normalizedEmail.endsWith('@gmail.com');
        const isWorkspace = typeof hd === 'string' && hd.trim().length > 0 &&
                            normalizedEmail.endsWith('@' + hd.trim().toLowerCase());

        if (!isGmail && !isWorkspace) {
            const err = new Error('An account with this email already exists. Please sign in with your password first, then link your Google account from your profile.');
            err.status = 409;
            throw err;
        }

        try {
            await userRepository.linkGoogleAccount(existingByEmail.user_id, googleSub);
        } catch (linkErr) {
            if (linkErr.code === 'ER_DUP_ENTRY') {
                const err = new Error('This Google account is already linked to another user.');
                err.status = 409;
                throw err;
            }
            throw linkErr;
        }

        await pool.query(
            'UPDATE users SET email_verified = 1, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?',
            [existingByEmail.user_id]
        );

        if (!existingByEmail.is_active) {
            const err = new Error('This account has been disabled.');
            err.status = 403;
            throw err;
        }

        const safeUser = await userRepository.findById(existingByEmail.user_id);
        const token = jwt.sign(
            {
                userId: existingByEmail.user_id,
                role: safeUser.role_name,
                token_type: 'access',
                jti: crypto.randomUUID(),
            },
            jwtConfig.secret,
            { expiresIn: jwtConfig.expiresIn }
        );
        return { user: safeUser, token };
    }

    // 3. Create new Google user (always assigned USER role, never ADMIN)
    const defaultRoleId = await userRepository.findRoleIdByName('USER');
    if (!defaultRoleId) {
        const err = new Error('Default USER role is not configured.');
        err.status = 500;
        throw err;
    }

    const displayName = (fullName && typeof fullName === 'string' && fullName.trim())
        ? fullName.trim()
        : normalizedEmail.split('@')[0];

    try {
        const userId = await userRepository.createGoogleUser({
            fullName: displayName,
            email: normalizedEmail,
            googleSub,
            roleId: defaultRoleId,
        });

        await pool.query(
            'UPDATE users SET email_verified = 1, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?',
            [userId]
        );

        const safeUser = await userRepository.findById(userId);
        const token = jwt.sign(
            {
                userId,
                role: safeUser.role_name,
                token_type: 'access',
                jti: crypto.randomUUID(),
            },
            jwtConfig.secret,
            { expiresIn: jwtConfig.expiresIn }
        );

        return { user: safeUser, token };
    } catch (createErr) {
        if (createErr.code === 'ER_DUP_ENTRY') {
            const concurrentUser = await userRepository.findByGoogleSub(googleSub);
            if (concurrentUser && concurrentUser.is_active) {
                const safeUser = await userRepository.findById(concurrentUser.user_id);
                const token = jwt.sign(
                    {
                        userId: concurrentUser.user_id,
                        role: safeUser.role_name,
                        token_type: 'access',
                        jti: crypto.randomUUID(),
                    },
                    jwtConfig.secret,
                    { expiresIn: jwtConfig.expiresIn }
                );
                return { user: safeUser, token };
            }
            const err = new Error('This Google account is already linked to another user.');
            err.status = 409;
            throw err;
        }
        throw createErr;
    }
}

module.exports = {
    register,
    login,
    loginWithGoogle,
    createVerificationToken,
    verifyEmailToken,
};