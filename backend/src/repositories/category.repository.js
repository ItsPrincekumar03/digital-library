const { pool } = require('../config/database');

async function create({ name, description }) {
    const [result] = await pool.query(
        'INSERT INTO categories (name, description) VALUES (?, ?)',
        [name, description || null]
    );
    return result.insertId;
}

async function findAll({ includeArchived = false } = {}) {
    const whereSql = includeArchived ? '' : 'WHERE c.is_archived = 0';
    const [rows] = await pool.query(
        `SELECT c.*, COUNT(bc.book_id) AS book_count
         FROM categories c
         LEFT JOIN book_categories bc ON bc.category_id = c.category_id
         ${whereSql}
         GROUP BY c.category_id
         ORDER BY c.name`
    );
    return rows;
}

async function findById(categoryId) {
    const [rows] = await pool.query('SELECT * FROM categories WHERE category_id = ? LIMIT 1', [categoryId]);
    return rows[0] || null;
}

async function findAssociatedBooks(categoryId, conn = pool) {
    const [rows] = await conn.query(
        `SELECT b.book_id, b.title, b.status
         FROM book_categories bc
         INNER JOIN books b ON b.book_id = bc.book_id
         WHERE bc.category_id = ?
         ORDER BY b.title ASC`,
        [categoryId]
    );
    return rows;
}

async function findByName(name) {
    const [rows] = await pool.query('SELECT * FROM categories WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1', [name]);
    return rows[0] || null;
}

async function findByNameExcluding(name, excludeId) {
    const [rows] = await pool.query(
        'SELECT category_id, is_archived FROM categories WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) AND category_id != ? LIMIT 1',
        [name, excludeId]
    );
    return rows[0] || null;
}

async function update(categoryId, { name, description }) {
    await pool.query('UPDATE categories SET name = ?, description = ? WHERE category_id = ?', [name, description || null, categoryId]);
}

async function archive(categoryId) {
    await pool.query('UPDATE categories SET is_archived = 1 WHERE category_id = ?', [categoryId]);
}

async function restore(categoryId) {
    await pool.query('UPDATE categories SET is_archived = 0 WHERE category_id = ?', [categoryId]);
}

async function deleteCategoryTransactionally(categoryId) {
    const conn = await pool.getConnection();
    try {
        await conn.beginTransaction();

        const [rows] = await conn.query(
            'SELECT * FROM categories WHERE category_id = ? LIMIT 1 FOR UPDATE',
            [categoryId]
        );
        const category = rows[0] || null;
        if (!category) {
            await conn.rollback();
            return { category: null, deleted: false, associatedBooks: [] };
        }

        const associatedBooks = await findAssociatedBooks(categoryId, conn);
        if (associatedBooks.length > 0) {
            await conn.rollback();
            return { category, deleted: false, associatedBooks };
        }

        await conn.query('DELETE FROM categories WHERE category_id = ?', [categoryId]);
        await conn.commit();
        return { category, deleted: true, associatedBooks: [] };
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
    findByName,
    findByNameExcluding,
    update,
    archive,
    restore,
    deleteCategoryTransactionally,
};