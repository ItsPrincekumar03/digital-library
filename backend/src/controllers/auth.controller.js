const jwt = require('jsonwebtoken');
const { OAuth2Client } = require('google-auth-library');
const authService = require('../services/auth.service');
const emailService = require('../utils/emailService');
const tokenBlacklist = require('../utils/tokenBlacklist');
const { logAuthEvent, getClientIp } = require('../utils/authAudit');
const {
    CSRF_COOKIE_NAME,
    getCsrfCookieOptions,
    generateCsrfToken,
    isValidSignedCsrfToken,
} = require('../middleware/csrf.middleware');

const COOKIE_NAME = 'token';

function getAuthCookieOptions() {
    return {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: 24 * 60 * 60 * 1000,
        path: '/',
    };
}

function issueCsrfToken(req, res, userId) {
    const existing = req.cookies ? req.cookies[CSRF_COOKIE_NAME] : null;
    const token = existing && isValidSignedCsrfToken(existing, userId)
        ? existing
        : generateCsrfToken(userId);

    res.cookie(CSRF_COOKIE_NAME, token, getCsrfCookieOptions());
    res.setHeader('X-CSRF-Token', token);
    return token;
}

async function register(req, res, next) {
    try {
        const { fullName, email, password } = req.body;
        const result = await authService.register({ fullName, email, password });

        await logAuthEvent('REGISTER_SUCCESS', {
            userId: result.user.user_id,
            ip: getClientIp(req),
            userAgent: req.headers['user-agent'] || null,
        });

        // Email verification dispatch is handled inside authService.register()

        const response = {
            success: true,
            message: 'Registration successful. Please verify your Gmail address before logging in.',
            data: { user: result.user },
        };

        if (process.env.NODE_ENV !== 'production') {
            response.data.verificationToken = result.verificationToken;
        }

        res.status(201).json(response);
    } catch (err) {
        next(err);
    }
}

// The session token is delivered only as an HttpOnly cookie. It is not included
// in the JSON body, so JavaScript cannot read the JWT.
async function login(req, res, next) {
    try {
        const { email, password } = req.body;
        const { user, token } = await authService.login({ email, password });

        res.cookie(COOKIE_NAME, token, getAuthCookieOptions());
        const csrfToken = generateCsrfToken(user.user_id);
        res.cookie(CSRF_COOKIE_NAME, csrfToken, getCsrfCookieOptions());
        res.setHeader('X-CSRF-Token', csrfToken);

        // SEC-04: log successful login (no password, no JWT)
        await logAuthEvent('LOGIN_SUCCESS', {
            userId: user.user_id,
            ip: getClientIp(req),
            userAgent: req.headers['user-agent'] || null,
        });

        res.status(200).json({
            success: true,
            message: 'Login successful.',
            data: { user, csrfToken },
        });
    } catch (err) {
        // SEC-04: log failed login attempt (email only, no password)
        if (err.status === 401 || err.status === 403) {
            await logAuthEvent('LOGIN_FAILURE', {
                userId: null,
                email: req.body?.email || null,
                ip: getClientIp(req),
                userAgent: req.headers['user-agent'] || null,
                reason: err.message,
            }).catch(() => {});
        }
        next(err);
    }
}

// Google Sign-In: verify Google ID token using google-auth-library and create/link account
async function googleLogin(req, res, next) {
    try {
        const { credential } = req.body || {};
        if (!credential || typeof credential !== 'string') {
            const err = new Error('Google credential is required.');
            err.status = 400;
            throw err;
        }

        // GIS double-submit CSRF cookie validation when submitted via standard GIS POST
        const gCsrfCookie = req.cookies ? req.cookies['g_csrf_token'] : null;
        const gCsrfBody = req.body ? req.body['g_csrf_token'] : null;
        if (gCsrfCookie || gCsrfBody) {
            if (!gCsrfCookie || !gCsrfBody || gCsrfCookie !== gCsrfBody) {
                const err = new Error('Invalid Google CSRF token.');
                err.status = 403;
                throw err;
            }
        }

        const googleClientId = process.env.GOOGLE_CLIENT_ID;
        if (!googleClientId) {
            const err = new Error('Google sign-in is not configured.');
            err.status = 503;
            err.expose = true;
            throw err;
        }

        const client = new OAuth2Client(googleClientId);
        let ticket;
        try {
            ticket = await client.verifyIdToken({
                idToken: credential,
                audience: googleClientId,
            });
        } catch (verifyErr) {
            if (verifyErr.code === 'ENOTFOUND' || verifyErr.code === 'ECONNREFUSED' || verifyErr.code === 'ETIMEDOUT') {
                const err = new Error('Google authentication service unavailable.');
                err.status = 503;
                err.expose = true;
                throw err;
            }
            const err = new Error(verifyErr.message || 'Invalid Google credential.');
            err.status = 401;
            throw err;
        }

        const payload = ticket.getPayload();
        if (!payload) {
            const err = new Error('Invalid Google credential payload.');
            err.status = 401;
            throw err;
        }

        // Verify audience matches configured client ID
        if (payload.aud !== googleClientId) {
            const err = new Error('Invalid Google audience.');
            err.status = 401;
            throw err;
        }

        // Verify issuer
        if (payload.iss !== 'https://accounts.google.com' && payload.iss !== 'accounts.google.com') {
            const err = new Error('Invalid Google issuer.');
            err.status = 401;
            throw err;
        }

        // Verify expiration
        if (!payload.exp || Date.now() / 1000 > Number(payload.exp)) {
            const err = new Error('Google credential has expired.');
            err.status = 401;
            throw err;
        }

        // Require verified email
        if (payload.email_verified !== true && payload.email_verified !== 'true') {
            const err = new Error('Google email is not verified.');
            err.status = 401;
            throw err;
        }

        // Require Google subject identifier
        if (!payload.sub) {
            const err = new Error('Google subject identifier is missing.');
            err.status = 401;
            throw err;
        }

        // Gmail-only policy: require @gmail.com domain
        const email = payload.email;
        if (!email || !email.toLowerCase().endsWith('@gmail.com')) {
            const err = new Error('Only Gmail accounts are allowed. Please use a valid Gmail address.');
            err.status = 403;
            throw err;
        }

        const { user, token } = await authService.loginWithGoogle({
            googleSub: payload.sub,
            email: payload.email,
            fullName: payload.name || null,
            hd: payload.hd || null,
        });

        res.cookie(COOKIE_NAME, token, getAuthCookieOptions());
        const csrfToken = generateCsrfToken(user.user_id);
        res.cookie(CSRF_COOKIE_NAME, csrfToken, getCsrfCookieOptions());
        res.setHeader('X-CSRF-Token', csrfToken);

        await logAuthEvent('LOGIN_SUCCESS', {
            userId: user.user_id,
            ip: getClientIp(req),
            userAgent: req.headers['user-agent'] || null,
        });

        res.status(200).json({
            success: true,
            message: 'Login successful.',
            data: { user, csrfToken },
        });
    } catch (err) {
        if (err.status === 401 || err.status === 403) {
            await logAuthEvent('LOGIN_FAILURE', {
                userId: null,
                email: req.body?.credential ? 'google' : null,
                ip: getClientIp(req),
                userAgent: req.headers['user-agent'] || null,
                reason: err.message,
            }).catch(() => {});
        }
        next(err);
    }
}

// Return public authentication configuration (e.g. Google Client ID)
async function getConfig(req, res) {
    const googleClientId = process.env.GOOGLE_CLIENT_ID || null;
    res.status(200).json({
        success: true,
        data: {
            googleClientId,
        },
    });
}

// Logout revokes the token in the database (see tokenBlacklist.js), so the
// token is rejected even after a server restart. It is only reachable through
// requireAuth, so req.user and req.token are always present here.
async function logout(req, res, next) {
    try {
        const token = req.token || (req.cookies ? req.cookies[COOKIE_NAME] : null);

        if (token) {
            const decoded = jwt.decode(token);

            if (decoded && decoded.exp) {
                await tokenBlacklist.revoke(
                    token,
                    req.user ? req.user.user_id : null,
                    new Date(decoded.exp * 1000)
                );
            }

            await tokenBlacklist.purgeExpired();
        }

        // SEC-04: log logout event (no JWT logged)
        await logAuthEvent('LOGOUT', {
            userId: req.user ? req.user.user_id : null,
            ip: getClientIp(req),
            userAgent: req.headers['user-agent'] || null,
        });

        res.clearCookie(COOKIE_NAME, getAuthCookieOptions());
        res.clearCookie(CSRF_COOKIE_NAME, getCsrfCookieOptions());
        res.status(200).json({ success: true, message: 'Logged out successfully.' });
    } catch (err) {
        next(err);
    }
}

async function me(req, res) {
    const csrfToken = issueCsrfToken(req, res, req.user.user_id);
    res.status(200).json({ success: true, data: { user: req.user, csrfToken } });
}

async function csrfToken(req, res) {
    const token = issueCsrfToken(req, res, req.user.user_id);
    res.status(200).json({ success: true, data: { csrfToken: token } });
}

// Verify email token
async function verifyEmail(req, res, next) {
    try {
        const token = req.query.token;
        if (!token) {
            const err = new Error('Verification token is required.');
            err.status = 400;
            throw err;
        }

        const userId = await authService.verifyEmailToken(token);
        if (!userId) {
            const err = new Error('Invalid or expired verification token.');
            err.status = 400;
            throw err;
        }

        res.status(200).json({
            success: true,
            message: 'Email verified successfully. You can now log in.',
        });
    } catch (err) {
        next(err);
    }
}

// Resend verification email
async function resendVerification(req, res, next) {
    const correlationId = require('crypto').randomUUID().substring(0, 8);
    try {
        const { email } = req.body;
        const validation = require('../utils/emailValidation').validateGmailEmail(email);
        if (!validation.valid) {
            console.warn('[RESEND VERIFICATION][' + correlationId + '] Validation failure: invalid Gmail address format');
            const err = new Error(validation.error);
            err.status = 400;
            throw err;
        }

        const user = await require('../repositories/user.repository').findByEmail(validation.email);
        if (!user) {
            console.log('[RESEND VERIFICATION][' + correlationId + '] Account not found (generic 200 returned for enumeration defense)');
            res.status(200).json({
                success: true,
                message: 'If an account exists with this email, a verification link has been sent.',
            });
            return;
        }

        if (user.email_verified) {
            console.log('[RESEND VERIFICATION][' + correlationId + '] Account is already verified (generic 200 returned; dispatch skipped for userId: ' + user.user_id + ')');
            res.status(200).json({
                success: true,
                message: 'If an account exists with this email, a verification link has been sent.',
            });
            return;
        }

        console.log('[RESEND VERIFICATION][' + correlationId + '] Email dispatch started for unverified userId: ' + user.user_id);
        const token = await authService.createVerificationToken(user.user_id);
        try {
            const info = await emailService.sendVerificationEmail({
                to: user.email,
                token,
                fullName: user.full_name,
            });
            console.log('[RESEND VERIFICATION][' + correlationId + '] SMTP accepted message:', {
                userId: user.user_id,
                messageId: info?.messageId || null,
                response: info?.response ? String(info.response).substring(0, 30) : null,
            });
        } catch (mailErr) {
            console.error('[RESEND VERIFICATION][' + correlationId + '] SMTP dispatch error (non-fatal):', mailErr.message);
        }

        const response = {
            success: true,
            message: 'If an account exists with this email, a verification link has been sent.',
        };
        if (process.env.NODE_ENV !== 'production') {
            response.data = { verificationToken: token };
        }
        res.status(200).json(response);
    } catch (err) {
        next(err);
    }
}

module.exports = {
    register,
    login,
    logout,
    me,
    csrfToken,
    googleLogin,
    getConfig,
    verifyEmail,
    resendVerification,
};