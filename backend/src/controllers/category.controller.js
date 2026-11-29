const categoryService = require('../services/category.service');
const { isAdmin } = require('../utils/bookVisibility');

async function create(req, res, next) {
    try {
        const category = await categoryService.createCategory(req.body);
        res.status(201).json({ success: true, message: 'Category created.', data: { category } });
    } catch (err) {
        if (err.status === 409 && err.code === 'CATEGORY_ARCHIVED_EXISTS' && err.archivedCategory) {
            return res.status(409).json({
                success: false,
                message: err.message,
                code: err.code,
                data: { archivedCategory: err.archivedCategory },
            });
        }
        next(err);
    }
}

async function getAll(req, res, next) {
    try {
        const includeArchived = req.query?.includeArchived === 'true' && isAdmin(req.user);
        const categories = await categoryService.getAllCategories({ includeArchived });
        res.status(200).json({ success: true, data: { categories } });
    } catch (err) { next(err); }
}

async function getById(req, res, next) {
    try {
        const category = await categoryService.getCategoryById(req.params.id);
        res.status(200).json({ success: true, data: { category } });
    } catch (err) { next(err); }
}

async function update(req, res, next) {
    try {
        const category = await categoryService.updateCategory(req.params.id, req.body);
        res.status(200).json({ success: true, message: 'Category updated.', data: { category } });
    } catch (err) { next(err); }
}

async function archive(req, res, next) {
    try {
        const category = await categoryService.archiveCategory(req.params.id);
        res.status(200).json({ success: true, message: 'Category archived.', data: { category } });
    } catch (err) { next(err); }
}

async function restore(req, res, next) {
    try {
        const category = await categoryService.restoreCategory(req.params.id);
        res.status(200).json({ success: true, message: 'Category restored.', data: { category } });
    } catch (err) { next(err); }
}

async function remove(req, res, next) {
    try {
        const deleted = await categoryService.deleteCategory(req.params.id);
        res.status(200).json({ success: true, message: 'Category permanently deleted.', data: deleted });
    } catch (err) {
        if (err.status === 409 && Array.isArray(err.associatedBooks)) {
            return res.status(409).json({
                success: false,
                message: err.message,
                code: err.code || 'CATEGORY_HAS_BOOKS',
                data: {
                    bookCount: err.associatedBooks.length,
                    books: err.associatedBooks,
                },
            });
        }
        next(err);
    }
}

module.exports = { create, getAll, getById, update, archive, restore, remove };