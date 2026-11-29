const jwt = require('jsonwebtoken');
const jwtConfig = require('../config/jwt.config');
const tokenBlacklist = require('../utils/tokenBlacklist');
const userRepository = require('../repositories/user.repository');

// Verifies the JWT from the cookie or Authorization header and attaches req.user.
// Any route using this middleware requires the user to be logged in.
async function requireAuth(req, res, next) {
    try {
        let token = req.cookies ? req.cookies.token : null;

        if (!token && req.headers.authorization) {
            const parts = req.headers.authorization.split(' ');
            if (parts.length === 2 && /^Bearer$/i.test(parts[0])) {
                token = parts[1];
            }
        }

        if (!token) {
            return res.status(401).json({ success: false, message: 'Authentication required.' });
        }

        if (await tokenBlacklist.isRevoked(token)) {
            return res.status(401).json({ success: false, message: 'Session has been logged out.' });
        }

        let decoded;
        try {
            decoded = jwt.verify(token, jwtConfig.secret);
        } catch (jwtErr) {
            return res.status(401).json({ success: false, message: 'Invalid or expired session.' });
        }
        if (decoded.token_type && decoded.token_type !== 'access') {
            return res.status(401).json({ success: false, message: 'Invalid token type for session authentication.' });
        }
        const user = await userRepository.findById(decoded.userId);

        if (!user || !user.is_active) {
            return res.status(401).json({ success: false, message: 'Account is not available.' });
        }

        req.user = user; // { user_id, full_name, email, is_active, created_at, role_name }
        req.token = token;
        next();
    } catch (err) {
        return res.status(503).json({
            success: false,
            code: 'SERVICE_UNAVAILABLE',
            message: 'Authentication service temporarily unavailable. Please try again later.'
        });
    }
}

module.exports = requireAuth;
