const categoryRepository = require('../repositories/category.repository');

function notFound() {
    const err = new Error('Category not found.');
    err.status = 404;
    return err;
}
function duplicate(message = 'This category already exists.', code = 'CATEGORY_ALREADY_EXISTS') {
    const err = new Error(message);
    err.status = 409;
    err.code = code;
    return err;
}

async function createCategory({ name, description }) {
    const normalizedName = String(name || '').trim();
    const existing = await categoryRepository.findByName(normalizedName);
    if (existing) {
        if (existing.is_archived) {
            const err = duplicate(
                `An archived category named "${existing.name}" already exists. You can restore it instead.`,
                'CATEGORY_ARCHIVED_EXISTS'
            );
            err.archivedCategory = existing;
            throw err;
        }
        throw duplicate('This category already exists.', 'CATEGORY_ALREADY_EXISTS');
    }
    try {
        const categoryId = await categoryRepository.create({ name: normalizedName, description });
        return categoryRepository.findById(categoryId);
    } catch (err) {
        if (err && err.code === 'ER_DUP_ENTRY') {
            const concurrent = await categoryRepository.findByName(normalizedName).catch(() => null);
            if (concurrent?.is_archived) {
                const archivedErr = duplicate(
                    `An archived category named "${concurrent.name}" already exists. You can restore it instead.`,
                    'CATEGORY_ARCHIVED_EXISTS'
                );
                archivedErr.archivedCategory = concurrent;
                throw archivedErr;
            }
            throw duplicate('This category already exists.', 'CATEGORY_ALREADY_EXISTS');
        }
        throw err;
    }
}

async function getAllCategories({ includeArchived = false } = {}) {
    return categoryRepository.findAll({ includeArchived });
}

async function getCategoryById(categoryId) {
    const category = await categoryRepository.findById(categoryId);
    if (!category) throw notFound();
    const associatedBooks = await categoryRepository.findAssociatedBooks(categoryId);
    return {
        ...category,
        book_count: associatedBooks.length,
        associated_books: associatedBooks,
    };
}

async function updateCategory(categoryId, { name, description }) {
    const existing = await categoryRepository.findById(categoryId);
    if (!existing) throw notFound();

    const conflict = await categoryRepository.findByNameExcluding(name, categoryId);
    if (conflict) throw duplicate();

    await categoryRepository.update(categoryId, { name, description });
    return categoryRepository.findById(categoryId);
}

async function archiveCategory(categoryId) {
    const existing = await categoryRepository.findById(categoryId);
    if (!existing) throw notFound();
    await categoryRepository.archive(categoryId);
    return categoryRepository.findById(categoryId);
}

async function restoreCategory(categoryId) {
    const existing = await categoryRepository.findById(categoryId);
    if (!existing) throw notFound();

    const conflict = await categoryRepository.findByNameExcluding(existing.name, categoryId);
    if (conflict && !conflict.is_archived) {
        throw duplicate('This category already exists.', 'CATEGORY_ALREADY_EXISTS');
    }

    await categoryRepository.restore(categoryId);
    return categoryRepository.findById(categoryId);
}

async function deleteCategory(categoryId) {
    const result = await categoryRepository.deleteCategoryTransactionally(categoryId);
    if (!result.category) throw notFound();

    if (result.associatedBooks.length > 0) {
        const sampleTitles = result.associatedBooks
            .slice(0, 3)
            .map((b) => `"${b.title}"`)
            .join(', ');
        const moreText = result.associatedBooks.length > 3
            ? ` and ${result.associatedBooks.length - 3} more`
            : '';
        const err = new Error(
            `Cannot delete category "${result.category.name}" because it is assigned to ${result.associatedBooks.length} book(s) (${sampleTitles}${moreText}). Reassign or remove the category from those books first.`
        );
        err.status = 409;
        err.code = 'CATEGORY_HAS_BOOKS';
        err.associatedBooks = result.associatedBooks;
        throw err;
    }

    return {
        categoryId: Number(result.category.category_id),
        name: result.category.name,
    };
}

module.exports = {
    createCategory,
    getAllCategories,
    getCategoryById,
    updateCategory,
    archiveCategory,
    restoreCategory,
    deleteCategory,
};