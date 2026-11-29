const authorService = require('../services/author.service');
const { isAdmin } = require('../utils/bookVisibility');

async function create(req, res, next) {
  try {
    const author = await authorService.createAuthor(req.body);
    res.status(201).json({ success: true, message: 'Author created.', data: { author } });
  } catch (err) { next(err); }
}

async function getAll(req, res, next) {
  try {
    const includeArchived = req.query?.includeArchived === 'true' && isAdmin(req.user);
    const authors = await authorService.getAllAuthors({ includeArchived });
    res.status(200).json({ success: true, data: { authors } });
  } catch (err) { next(err); }
}

async function getById(req, res, next) {
  try {
    const author = await authorService.getAuthorById(req.params.id);
    res.status(200).json({ success: true, data: { author } });
  } catch (err) { next(err); }
}

async function update(req, res, next) {
  try {
    const author = await authorService.updateAuthor(req.params.id, req.body);
    res.status(200).json({ success: true, message: 'Author updated.', data: { author } });
  } catch (err) { next(err); }
}

async function archive(req, res, next) {
  try {
    const author = await authorService.archiveAuthor(req.params.id);
    res.status(200).json({ success: true, message: 'Author archived.', data: { author } });
  } catch (err) { next(err); }
}

async function restore(req, res, next) {
  try {
    const author = await authorService.restoreAuthor(req.params.id);
    res.status(200).json({ success: true, message: 'Author restored.', data: { author } });
  } catch (err) { next(err); }
}

async function remove(req, res, next) {
  try {
    const deleted = await authorService.deleteAuthor(req.params.id);
    res.status(200).json({ success: true, message: 'Author permanently deleted.', data: deleted });
  } catch (err) {
    if (err.status === 409 && Array.isArray(err.associatedBooks)) {
      return res.status(409).json({
        success: false,
        message: err.message,
        code: err.code || 'AUTHOR_HAS_BOOKS',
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