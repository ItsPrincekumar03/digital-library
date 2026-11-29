import { api } from "../api.js";
import { loadCoverIntoElements } from "../coverLoader.js";
import { auth } from "../auth.js";
import { ui } from "../ui.js";
import {
    fetchAllCategories,
    normalizeSortValue,
    populateCategoryOptions,
    populateSortOptions,
} from "../bookFilters.js";

const DEFAULT_PAGE_SIZE = 20;
const ALLOWED_PAGE_SIZES = new Set([12, 20, 40]);
const MAX_SEARCH_LENGTH = 200;
const SEARCH_DEBOUNCE_MS = 300;

function element(id) {
    return document.getElementById(id);
}

function readStateFromUrl() {
    const params = new URLSearchParams(window.location.search);

    const pageValue = Number.parseInt(params.get("page") || "1", 10);
    const page = Number.isInteger(pageValue) && pageValue > 0 ? pageValue : 1;

    const limitValue = Number.parseInt(params.get("limit") || String(DEFAULT_PAGE_SIZE), 10);
    const limit = ALLOWED_PAGE_SIZES.has(limitValue) ? limitValue : DEFAULT_PAGE_SIZE;

    const rawFormat = (params.get("fileFormat") || "").trim().toUpperCase();
    const fileFormat = rawFormat === "PDF" || rawFormat === "EPUB" ? rawFormat : "";

    const rawView = (params.get("view") || "").trim().toLowerCase();
    const view = rawView === "list" ? "list" : "grid";

    return {
        page,
        limit,
        search: (params.get("search") || "").trim().slice(0, MAX_SEARCH_LENGTH),
        category: params.get("category") || "",
        fileFormat,
        sort: normalizeSortValue(params.get("sort"), params.get("order")),
        view,
    };
}

let state = readStateFromUrl();
let currentBooks = [];
let availableCategories = [];
let recentBooksCache = null;
let requestNumber = 0;
let savedBookIds = new Set();
let searchDebounceTimer = null;

function updateUrl() {
    const params = new URLSearchParams();
    params.set("page", String(state.page));

    if (state.limit !== DEFAULT_PAGE_SIZE) {
        params.set("limit", String(state.limit));
    }
    if (state.search) {
        params.set("search", state.search);
    }
    if (state.category) {
        params.set("category", state.category);
    }
    if (state.fileFormat) {
        params.set("fileFormat", state.fileFormat);
    }

    const [sort, order] = state.sort.split(":");
    if (sort !== "created_at" || order !== "DESC") {
        params.set("sort", sort);
        params.set("order", order);
    }
    if (state.view === "list") {
        params.set("view", "list");
    }

    const query = params.toString();
    const nextUrl = query ? `${window.location.pathname}?${query}` : window.location.pathname;
    window.history.replaceState(null, "", nextUrl);
}

function hasActiveFilters() {
    return Boolean(state.search || state.category || state.fileFormat);
}

function showMessage(node, message) {
    if (!node) return;
    node.textContent = message;
    node.hidden = !message;
}

function friendlyError(error) {
    if (!error || typeof error.status !== "number") {
        return "The library could not be loaded. Check your connection and try again.";
    }
    if (error.status === 401) return "Please log in to browse the library.";
    if (error.status === 403) return "Your account does not have access to this library.";
    if (error.status === 404) return "The requested library information could not be found.";
    if (error.status === 429) return "Too many requests. Wait a moment, then try again.";
    if (error.status >= 500) return "The library server is temporarily unavailable. Please try again later.";
    return "The library request could not be completed. Please try again.";
}

function openBook(bookId) {
    const numericBookId = Number(bookId);
    if (!Number.isSafeInteger(numericBookId) || numericBookId < 1) {
        showMessage(element("library-error"), "This book does not have a valid ID.");
        return;
    }

    const bookUrl = new URL("book.html", window.location.href);
    bookUrl.searchParams.set("id", String(numericBookId));
    window.location.assign(bookUrl.href);
}

function formatDate(value) {
    if (!value) return "";
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return "";
    return parsed.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function buildRelationBadges(book) {
    const wrap = document.createElement("div");
    wrap.className = "book-card-badges";

    const categories = Array.isArray(book.categories) ? book.categories : [];
    for (const category of categories.slice(0, 2)) {
        if (category?.name) {
            const badge = document.createElement("span");
            badge.className = "book-meta-badge";
            badge.textContent = category.name;
            badge.title = category.name;
            wrap.append(badge);
        }
    }

    if (book.file_format) {
        const fmt = document.createElement("span");
        fmt.className = "book-meta-badge book-meta-badge-format";
        fmt.textContent = String(book.file_format).toUpperCase();
        wrap.append(fmt);
    }

    return wrap;
}

async function loadSavedBookIds() {
    if (!auth.isAuthenticated()) {
        savedBookIds = new Set();
        return;
    }
    try {
        const res = await api.get("/private-library/saved");
        const list = res?.data?.savedBooks;
        savedBookIds = new Set(Array.isArray(list) ? list.map((b) => Number(b.book_id)) : []);
    } catch (_) {
        savedBookIds = new Set();
    }
}

function syncSaveControls(saveButton, removeButton, bookId, bookTitle) {
    const isSaved = savedBookIds.has(Number(bookId));
    if (isSaved) {
        saveButton.textContent = "Saved";
        saveButton.className = "button button-saved";
        saveButton.disabled = true;
        saveButton.title = "Saved to My Library";
        saveButton.setAttribute("aria-pressed", "true");
        saveButton.setAttribute("aria-label", `${bookTitle} is saved to My Library`);
        removeButton.hidden = false;
        removeButton.disabled = false;
    } else {
        saveButton.textContent = "Save";
        saveButton.className = "button button-secondary";
        saveButton.disabled = false;
        saveButton.title = "Save to My Library";
        saveButton.setAttribute("aria-pressed", "false");
        saveButton.setAttribute("aria-label", `Save ${bookTitle} to My Library`);
        removeButton.hidden = true;
        removeButton.disabled = false;
    }
}

function createBookCard(book) {
    const card = document.createElement("article");
    card.className = "book-card";

    const coverWrap = document.createElement("div");
    coverWrap.className = "book-card-cover-wrap";

    const cover = document.createElement("img");
    cover.className = "book-card-cover";
    cover.loading = "lazy";
    cover.hidden = true;

    const placeholder = document.createElement("div");
    placeholder.className = "cover-placeholder";
    placeholder.textContent = "No cover";

    const fallbackApiPath = Number.isSafeInteger(Number(book.book_id)) && Number(book.book_id) >= 1
        ? `/books/${encodeURIComponent(String(book.book_id))}/cover`
        : "";

    const bookTitle = typeof book.title === "string" && book.title.trim() ? book.title.trim() : "Untitled book";
    loadCoverIntoElements(cover, placeholder, {
        coverPath: book.cover_path,
        fallbackApiPath,
        altText: `Cover of ${bookTitle}`,
    });

    coverWrap.append(cover, placeholder);

    const content = document.createElement("div");
    content.className = "book-card-content";

    const title = document.createElement("h3");
    title.className = "book-card-title";
    title.textContent = bookTitle;
    title.title = bookTitle;
    content.append(title);

    const authors = Array.isArray(book.authors) ? book.authors : [];
    const authorNames = authors.map((a) => a?.name).filter(Boolean);
    if (authorNames.length > 0) {
        const authorLine = document.createElement("p");
        authorLine.className = "book-card-author";
        authorLine.textContent = authorNames.join(", ");
        authorLine.title = authorNames.join(", ");
        content.append(authorLine);
    }

    const badges = buildRelationBadges(book);
    if (badges.childElementCount > 0) {
        content.append(badges);
    }

    if (typeof book.description === "string" && book.description.trim()) {
        const description = document.createElement("p");
        description.className = "book-card-description";
        description.textContent = book.description.trim();
        content.append(description);
    }

    const formattedDate = formatDate(book.publication_date);
    if (formattedDate) {
        const meta = document.createElement("p");
        meta.className = "book-card-meta";
        meta.textContent = `Published ${formattedDate}`;
        content.append(meta);
    }

    const actions = document.createElement("div");
    actions.className = "book-card-actions";

    const viewButton = document.createElement("button");
    viewButton.type = "button";
    viewButton.className = "button button-primary";
    viewButton.textContent = "View book";
    viewButton.setAttribute("aria-label", `View book: ${bookTitle}`);
    viewButton.addEventListener("click", () => openBook(book.book_id));

    const saveButton = document.createElement("button");
    saveButton.type = "button";

    const removeButton = document.createElement("button");
    removeButton.type = "button";
    removeButton.className = "button button-danger";
    removeButton.textContent = "Remove";
    removeButton.title = "Remove from My Library";
    removeButton.setAttribute("aria-label", `Remove ${bookTitle} from My Library`);

    syncSaveControls(saveButton, removeButton, book.book_id, bookTitle);

    saveButton.addEventListener("click", async () => {
        const idNum = Number(book.book_id);
        if (savedBookIds.has(idNum) || saveButton.disabled) return;
        saveButton.disabled = true;
        saveButton.textContent = "Saving…";
        try {
            await api.post(`/private-library/saved/${encodeURIComponent(String(idNum))}`, {});
            savedBookIds.add(idNum);
            ui.showToast(`Saved "${bookTitle}" to your private library.`, "success");
        } catch (err) {
            ui.showToast(err?.message || "Could not save book to your private library.", "error");
        } finally {
            syncSaveControls(saveButton, removeButton, idNum, bookTitle);
        }
    });

    removeButton.addEventListener("click", async () => {
        const idNum = Number(book.book_id);
        if (!savedBookIds.has(idNum) || removeButton.disabled) return;
        const ok = window.confirm(`Remove "${bookTitle}" from your personal library? The original book will remain in the public library.`);
        if (!ok) return;
        removeButton.disabled = true;
        removeButton.textContent = "Removing…";
        try {
            await api.delete(`/private-library/saved/${encodeURIComponent(String(idNum))}`);
            savedBookIds.delete(idNum);
            ui.showToast(`Removed "${bookTitle}" from your private library.`, "info");
        } catch (err) {
            ui.showToast(err?.message || "Could not remove book from your private library.", "error");
        } finally {
            removeButton.textContent = "Remove";
            syncSaveControls(saveButton, removeButton, idNum, bookTitle);
        }
    });

    actions.append(viewButton, saveButton, removeButton);
    content.append(actions);
    card.append(coverWrap, content);
    return card;
}

function syncViewMode() {
    const grid = element("book-grid");
    const gridBtn = element("view-grid-btn");
    const listBtn = element("view-list-btn");
    const isList = state.view === "list";

    if (grid) {
        grid.classList.toggle("is-list-view", isList);
    }
    if (gridBtn) {
        gridBtn.classList.toggle("is-active", !isList);
        gridBtn.setAttribute("aria-pressed", !isList ? "true" : "false");
    }
    if (listBtn) {
        listBtn.classList.toggle("is-active", isList);
        listBtn.setAttribute("aria-pressed", isList ? "true" : "false");
    }
}

function renderActiveFilterChips() {
    const container = element("library-active-filters");
    const resetBtn = element("reset-filters");
    const active = hasActiveFilters();

    if (resetBtn) {
        resetBtn.hidden = !active;
    }
    if (!container) return;

    container.replaceChildren();
    if (!active) {
        container.hidden = true;
        return;
    }

    const chips = [];
    if (state.search) {
        chips.push({
            label: `Search: "${state.search}"`,
            clear: () => {
                state.search = "";
                const input = element("library-search");
                if (input) input.value = "";
            },
        });
    }
    if (state.category) {
        const matched = availableCategories.find((c) => String(c.category_id) === String(state.category));
        chips.push({
            label: `Category: ${matched?.name || state.category}`,
            clear: () => {
                state.category = "";
                const select = element("category-filter");
                if (select) select.value = "";
            },
        });
    }
    if (state.fileFormat) {
        chips.push({
            label: `Format: ${state.fileFormat}`,
            clear: () => {
                state.fileFormat = "";
                const select = element("format-filter");
                if (select) select.value = "";
            },
        });
    }

    container.hidden = chips.length === 0;
    for (const chip of chips) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "library-filter-chip";
        btn.setAttribute("aria-label", `Remove ${chip.label}`);
        btn.textContent = `${chip.label} ×`;
        btn.addEventListener("click", () => {
            chip.clear();
            state.page = 1;
            updateUrl();
            loadBooks();
        });
        container.append(btn);
    }
}

function renderDiscoverySections() {
    const discoveryEl = element("library-discovery");
    const categoriesWrap = element("discovery-categories-wrap");
    const categoriesBox = element("discovery-categories");
    const recentWrap = element("discovery-recent-wrap");
    const recentBox = element("discovery-recent");
    if (!discoveryEl) return;

    const showDiscovery = !hasActiveFilters() && state.page === 1;
    if (!showDiscovery) {
        discoveryEl.hidden = true;
        return;
    }

    let hasAnyBlock = false;

    if (categoriesWrap && categoriesBox && availableCategories.length > 0) {
        categoriesBox.replaceChildren();
        for (const cat of availableCategories) {
            if (!cat?.category_id || typeof cat?.name !== "string") continue;
            const pill = document.createElement("button");
            pill.type = "button";
            pill.className = "discovery-category-pill";
            pill.textContent = cat.name;
            pill.addEventListener("click", () => {
                state.category = String(cat.category_id);
                state.page = 1;
                const catSelect = element("category-filter");
                if (catSelect) catSelect.value = state.category;
                updateUrl();
                loadBooks();
            });
            categoriesBox.append(pill);
        }
        categoriesWrap.hidden = categoriesBox.childElementCount === 0;
        if (!categoriesWrap.hidden) hasAnyBlock = true;
    }

    if (recentWrap && recentBox && Array.isArray(recentBooksCache) && recentBooksCache.length > 0) {
        recentBox.replaceChildren();
        for (const book of recentBooksCache.slice(0, 5)) {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "discovery-recent-card";
            btn.addEventListener("click", () => openBook(book.book_id));

            const thumb = document.createElement("div");
            thumb.className = "discovery-recent-thumb";
            const img = document.createElement("img");
            img.loading = "lazy";
            img.hidden = true;
            const ph = document.createElement("div");
            ph.className = "cover-placeholder";
            ph.textContent = "Book";
            const bookTitle = typeof book.title === "string" && book.title.trim() ? book.title.trim() : "Untitled book";
            loadCoverIntoElements(img, ph, {
                coverPath: book.cover_path,
                fallbackApiPath: `/books/${encodeURIComponent(String(book.book_id))}/cover`,
                altText: `Cover of ${bookTitle}`,
            });
            thumb.append(img, ph);

            const info = document.createElement("div");
            info.className = "discovery-recent-info";
            const t = document.createElement("span");
            t.className = "discovery-recent-title";
            t.textContent = bookTitle;
            info.append(t);

            const authorNames = Array.isArray(book.authors) ? book.authors.map((a) => a?.name).filter(Boolean) : [];
            if (authorNames.length > 0) {
                const a = document.createElement("span");
                a.className = "discovery-recent-author";
                a.textContent = authorNames.join(", ");
                info.append(a);
            }

            btn.append(thumb, info);
            recentBox.append(btn);
        }
        recentWrap.hidden = false;
        hasAnyBlock = true;
    } else if (recentWrap) {
        recentWrap.hidden = true;
    }

    discoveryEl.hidden = !hasAnyBlock;
}

function renderBooks(books, meta) {
    const grid = element("book-grid");
    grid.replaceChildren();
    syncViewMode();
    renderActiveFilterChips();
    renderDiscoverySections();

    const summary = element("results-summary");
    const total = Number.isFinite(Number(meta?.totalItems)) ? Number(meta.totalItems) : books.length;

    if (hasActiveFilters()) {
        summary.textContent = `${total} matching book${total === 1 ? "" : "s"}`;
    } else {
        summary.textContent = `${total} published book${total === 1 ? "" : "s"} in the catalogue`;
    }

    for (const book of books) {
        grid.append(createBookCard(book));
    }

    const empty = element("library-empty");
    const emptyMessage = element("library-empty-message");
    const emptyReset = element("empty-reset-filters");

    if (books.length === 0) {
        if (hasActiveFilters()) {
            emptyMessage.textContent = "No published books match your current search or filters.";
            if (emptyReset) emptyReset.hidden = false;
        } else {
            emptyMessage.textContent = "There are no published books in the catalogue yet.";
            if (emptyReset) emptyReset.hidden = true;
        }
        empty.hidden = false;
    } else {
        empty.hidden = true;
        if (emptyReset) emptyReset.hidden = true;
    }

    const totalPages = Math.max(1, Number.parseInt(meta?.totalPages, 10) || 1);
    const page = Math.min(state.page, totalPages);

    element("pagination").hidden = totalPages <= 1;
    element("previous-page").disabled = page <= 1;
    element("next-page").disabled = page >= totalPages;
    element("page-indicator").textContent = `Page ${page} of ${totalPages}`;
}

async function loadCategories() {
    const categories = await fetchAllCategories();
    availableCategories = categories;
    state.category = populateCategoryOptions(
        element("category-filter"),
        categories,
        state.category
    );
}

async function loadRecentlyAdded() {
    if (recentBooksCache !== null) return;
    try {
        const res = await api.get("/books?page=1&limit=5&sort=created_at&order=DESC");
        const list = res?.data?.books;
        recentBooksCache = Array.isArray(list) ? list : [];
    } catch (_) {
        recentBooksCache = [];
    }
}

async function loadBooks() {
    const thisRequest = ++requestNumber;

    const loading = element("library-loading");
    const errorBox = element("library-error");
    const grid = element("book-grid");

    loading.hidden = false;
    errorBox.hidden = true;
    element("library-empty").hidden = true;
    grid.setAttribute("aria-busy", "true");

    try {
        const [sort, order] = state.sort.split(":");
        const params = new URLSearchParams({
            page: String(state.page),
            limit: String(state.limit),
            sort,
            order,
        });

        if (state.search) params.set("search", state.search);
        if (state.category) params.set("category", state.category);
        if (state.fileFormat) params.set("fileFormat", state.fileFormat);

        const response = await api.get(`/books?${params.toString()}`);
        const books = response?.data?.books;
        const meta = response?.data?.meta;

        if (!Array.isArray(books) || !meta || typeof meta !== "object") {
            throw new Error("The book response did not match the current API format.");
        }

        if (thisRequest !== requestNumber) return;

        currentBooks = books;
        renderBooks(currentBooks, meta);
    } catch (error) {
        if (thisRequest !== requestNumber) return;

        grid.replaceChildren();
        showMessage(errorBox, friendlyError(error));
        element("library-empty").hidden = true;
        element("pagination").hidden = true;
    } finally {
        if (thisRequest === requestNumber) {
            loading.hidden = true;
            grid.setAttribute("aria-busy", "false");
        }
    }
}

function resetAllFilters() {
    if (searchDebounceTimer) {
        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = null;
    }
    state.search = "";
    state.category = "";
    state.fileFormat = "";
    state.sort = "created_at:DESC";
    state.page = 1;

    syncControlsFromState();
    updateUrl();
    loadBooks();
}

function syncControlsFromState() {
    const searchInput = element("library-search");
    if (searchInput) searchInput.value = state.search;
    const catSelect = element("category-filter");
    if (catSelect) catSelect.value = state.category;
    const fmtSelect = element("format-filter");
    if (fmtSelect) fmtSelect.value = state.fileFormat;
    const sortSelect = element("sort-filter");
    if (sortSelect) sortSelect.value = state.sort;
    const sizeSelect = element("library-page-size");
    if (sizeSelect) sizeSelect.value = String(state.limit);
    syncViewMode();
}

function bindEvents() {
    element("library-search-form")?.addEventListener("submit", (event) => {
        event.preventDefault();
        if (searchDebounceTimer) {
            clearTimeout(searchDebounceTimer);
            searchDebounceTimer = null;
        }
        state.search = (element("library-search")?.value || "").trim().slice(0, MAX_SEARCH_LENGTH);
        state.page = 1;
        updateUrl();
        loadBooks();
    });

    element("library-search")?.addEventListener("input", () => {
        if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(() => {
            const nextSearch = (element("library-search")?.value || "").trim().slice(0, MAX_SEARCH_LENGTH);
            if (nextSearch !== state.search) {
                state.search = nextSearch;
                state.page = 1;
                updateUrl();
                loadBooks();
            }
        }, SEARCH_DEBOUNCE_MS);
    });

    element("clear-search")?.addEventListener("click", () => {
        if (searchDebounceTimer) {
            clearTimeout(searchDebounceTimer);
            searchDebounceTimer = null;
        }
        const input = element("library-search");
        if (input) {
            input.value = "";
            input.focus();
        }
        if (state.search) {
            state.search = "";
            state.page = 1;
            updateUrl();
            loadBooks();
        }
    });

    element("reset-filters")?.addEventListener("click", resetAllFilters);
    element("empty-reset-filters")?.addEventListener("click", resetAllFilters);

    element("category-filter")?.addEventListener("change", () => {
        state.category = element("category-filter")?.value || "";
        state.page = 1;
        updateUrl();
        loadBooks();
    });

    element("format-filter")?.addEventListener("change", () => {
        state.fileFormat = element("format-filter")?.value || "";
        state.page = 1;
        updateUrl();
        loadBooks();
    });

    element("sort-filter")?.addEventListener("change", () => {
        const raw = element("sort-filter")?.value || "created_at:DESC";
        const [sort, order] = raw.split(":");
        state.sort = normalizeSortValue(sort, order);
        state.page = 1;
        updateUrl();
        loadBooks();
    });

    element("library-page-size")?.addEventListener("change", () => {
        const parsed = Number.parseInt(element("library-page-size")?.value || "", 10);
        state.limit = ALLOWED_PAGE_SIZES.has(parsed) ? parsed : DEFAULT_PAGE_SIZE;
        state.page = 1;
        updateUrl();
        loadBooks();
    });

    element("view-grid-btn")?.addEventListener("click", () => {
        if (state.view === "grid") return;
        state.view = "grid";
        syncViewMode();
        updateUrl();
    });

    element("view-list-btn")?.addEventListener("click", () => {
        if (state.view === "list") return;
        state.view = "list";
        syncViewMode();
        updateUrl();
    });

    element("previous-page")?.addEventListener("click", () => {
        if (state.page > 1) {
            state.page -= 1;
            updateUrl();
            loadBooks();
        }
    });

    element("next-page")?.addEventListener("click", () => {
        state.page += 1;
        updateUrl();
        loadBooks();
    });

    window.addEventListener("popstate", () => {
        state = readStateFromUrl();
        syncControlsFromState();
        loadBooks();
    });
}

export async function init() {
    bindEvents();

    populateSortOptions(element("sort-filter"), state.sort);
    syncControlsFromState();

    if (!auth.isAuthenticated()) {
        element("library-loading").hidden = true;
        element("library-empty").hidden = true;
        element("pagination").hidden = true;

        showMessage(
            element("library-error"),
            "Please log in to browse the library. Book discovery requires an authenticated account."
        );
        return;
    }

    try {
        await Promise.all([loadCategories(), loadSavedBookIds(), loadRecentlyAdded()]);
        syncControlsFromState();
        updateUrl();
        await loadBooks();
    } catch (error) {
        element("library-loading").hidden = true;
        showMessage(element("library-error"), friendlyError(error));
    }
}
