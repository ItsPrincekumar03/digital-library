const { pool } = require('../config/database');

// All raw SQL for the users table lives here.
// Controllers/services never write SQL directly.

async function findByEmail(email) {
    const [rows] = await pool.query(
        'SELECT * FROM users WHERE email = ? LIMIT 1',
        [email]
    );
    return rows[0] || null;
}

async function findById(userId) {
    const [rows] = await pool.query(
        `SELECT u.user_id, u.full_name, u.email, u.is_active, u.email_verified, u.created_at, r.role_name
     FROM users u
     JOIN roles r ON u.role_id = r.role_id
     WHERE u.user_id = ? LIMIT 1`,
        [userId]
    );
    return rows[0] || null;
}

async function findRoleIdByName(roleName) {
    const [rows] = await pool.query(
        'SELECT role_id FROM roles WHERE role_name = ? LIMIT 1',
        [roleName]
    );
    return rows[0] ? rows[0].role_id : null;
}

async function createUser({ fullName, email, passwordHash, roleId }) {
    const [result] = await pool.query(
        `INSERT INTO users (role_id, full_name, email, password_hash, is_active)
     VALUES (?, ?, ?, ?, 1)`,
        [roleId, fullName, email, passwordHash]
    );
    return result.insertId;
}

async function findByGoogleSub(googleSub) {
    const [rows] = await pool.query(
        'SELECT * FROM users WHERE google_sub = ? LIMIT 1',
        [googleSub]
    );
    return rows[0] || null;
}

async function createGoogleUser({ fullName, email, googleSub, roleId }) {
    const [result] = await pool.query(
        `INSERT INTO users (role_id, full_name, email, password_hash, google_sub, email_verified, is_active)
     VALUES (?, ?, ?, NULL, ?, 1, 1)`,
        [roleId, fullName, email, googleSub]
    );
    return result.insertId;
}

async function linkGoogleAccount(userId, googleSub) {
    await pool.query(
        `UPDATE users SET google_sub = ?, email_verified = 1, updated_at = CURRENT_TIMESTAMP WHERE user_id = ?`,
        [googleSub, userId]
    );
}

async function findByEmailExcludingUser(email, excludeUserId) {
    const [rows] = await pool.query(
        'SELECT user_id FROM users WHERE email = ? AND user_id != ? LIMIT 1',
        [email, excludeUserId]
    );
    return rows[0] || null;
}

async function updateProfile(userId, { fullName, email }) {
    await pool.query(
        `UPDATE users
     SET full_name = ?, email = ?, updated_at = CURRENT_TIMESTAMP
     WHERE user_id = ?`,
        [fullName, email, userId]
    );
}

async function updatePassword(userId, newPasswordHash) {
    await pool.query(
        `UPDATE users
     SET password_hash = ?, updated_at = CURRENT_TIMESTAMP
     WHERE user_id = ?`,
        [newPasswordHash, userId]
    );
}

async function findPasswordHashById(userId) {
    const [rows] = await pool.query(
        'SELECT password_hash FROM users WHERE user_id = ? LIMIT 1',
        [userId]
    );
    return rows[0] ? rows[0].password_hash : null;
}

module.exports = {
    findByEmail,
    findById,
    findRoleIdByName,
    createUser,
    findByGoogleSub,
    createGoogleUser,
    linkGoogleAccount,
    findByEmailExcludingUser,
    updateProfile,
    updatePassword,
    findPasswordHashById,
};