const { pool } = require('../config/database');

async function create({ name, bio }) {
    const [result] = await pool.query(
        'INSERT INTO authors (name, bio) VALUES (?, ?)',
        [name, bio || null]
    );
    return result.insertId;
}

async function findAll({ includeArchived = false } = {}) {
    const whereSql = includeArchived ? '' : 'WHERE a.is_archived = 0';
    const [rows] = await pool.query(
        `SELECT a.*, COUNT(ba.book_id) AS book_count
         FROM authors a
         LEFT JOIN book_authors ba ON ba.author_id = a.author_id
         ${whereSql}
         GROUP BY a.author_id
         ORDER BY a.name`
    );
    return rows;
}

async function findById(authorId) {
    const [rows] = await pool.query('SELECT * FROM authors WHERE author_id = ? LIMIT 1', [authorId]);
    return rows[0] || null;
}

async function findAssociatedBooks(authorId, conn = pool) {
    const [rows] = await conn.query(
        `SELECT b.book_id, b.title, b.status
         FROM book_authors ba
         INNER JOIN books b ON b.book_id = ba.book_id
         WHERE ba.author_id = ?
         ORDER BY b.title ASC`,
        [authorId]
    );
    return rows;
}

async function update(authorId, { name, bio }) {
    await pool.query('UPDATE authors SET name = ?, bio = ? WHERE author_id = ?', [name, bio || null, authorId]);
}

async function archive(authorId) {
    await pool.query('UPDATE authors SET is_archived = 1 WHERE author_id = ?', [authorId]);
}

async function restore(authorId) {
    await pool.query('UPDATE authors SET is_archived = 0 WHERE author_id = ?', [authorId]);
}

async function deleteAuthorTransactionally(authorId) {
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();

        const [rows] = await conn.query(
            'SELECT * FROM authors WHERE author_id = ? LIMIT 1 FOR UPDATE',
            [authorId]
        );
        const author = rows[0] || null;
        if (!author) {
            await conn.rollback();
            return { author: null, deleted: false, associatedBooks: [] };
        }

        const associatedBooks = await findAssociatedBooks(authorId, conn);
        if (associatedBooks.length > 0) {
            await conn.rollback();
            return { author, deleted: false, associatedBooks };
        }

        await conn.query('DELETE FROM authors WHERE author_id = ?', [authorId]);
        await conn.commit();
        return { author, deleted: true, associatedBooks: [] };
    } catch (err) {
        await conn.rollback().catch(() => {});
        throw err;
    } finally {
        conn.release();
    }
}

module.exports = {
    create,
    findAll,
    findById,
    findAssociatedBooks,
    update,
    archive,
    restore,
    deleteAuthorTransactionally,
};