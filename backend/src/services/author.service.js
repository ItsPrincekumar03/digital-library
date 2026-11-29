const authorRepository = require('../repositories/author.repository');

function notFound() {
  const err = new Error('Author not found.');
  err.status = 404;
  return err;
}

async function createAuthor({ name, bio }) {
  const authorId = await authorRepository.create({ name, bio });
  return authorRepository.findById(authorId);
}

async function getAllAuthors({ includeArchived = false } = {}) {
  return authorRepository.findAll({ includeArchived });
}

async function getAuthorById(authorId) {
  const author = await authorRepository.findById(authorId);
  if (!author) throw notFound();
  const associatedBooks = await authorRepository.findAssociatedBooks(authorId);
  return {
    ...author,
    book_count: associatedBooks.length,
    associated_books: associatedBooks,
  };
}

async function updateAuthor(authorId, { name, bio }) {
  const existing = await authorRepository.findById(authorId);
  if (!existing) throw notFound();
  await authorRepository.update(authorId, { name, bio });
  return authorRepository.findById(authorId);
}

async function archiveAuthor(authorId) {
  const existing = await authorRepository.findById(authorId);
  if (!existing) throw notFound();
  await authorRepository.archive(authorId);
  return authorRepository.findById(authorId);
}

async function restoreAuthor(authorId) {
  const existing = await authorRepository.findById(authorId);
  if (!existing) throw notFound();
  await authorRepository.restore(authorId);
  return authorRepository.findById(authorId);
}

async function deleteAuthor(authorId) {
  const result = await authorRepository.deleteAuthorTransactionally(authorId);
  if (!result.author) throw notFound();

  if (result.associatedBooks.length > 0) {
    const sampleTitles = result.associatedBooks
      .slice(0, 3)
      .map((b) => `"${b.title}"`)
      .join(', ');
    const moreText = result.associatedBooks.length > 3
      ? ` and ${result.associatedBooks.length - 3} more`
      : '';
    const err = new Error(
      `Cannot delete author "${result.author.name}" because it is associated with ${result.associatedBooks.length} book(s) (${sampleTitles}${moreText}). Reassign or remove the author from those books first.`
    );
    err.status = 409;
    err.code = 'AUTHOR_HAS_BOOKS';
    err.associatedBooks = result.associatedBooks;
    throw err;
  }

  return {
    authorId: Number(result.author.author_id),
    name: result.author.name,
  };
}

module.exports = {
  createAuthor,
  getAllAuthors,
  getAuthorById,
  updateAuthor,
  archiveAuthor,
  restoreAuthor,
  deleteAuthor,
};