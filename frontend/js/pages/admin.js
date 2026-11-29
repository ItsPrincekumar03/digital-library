import { auth } from "../auth.js";
import { api } from "../api.js";
import { ui } from "../ui.js";
import { loadCoverIntoElements } from "../coverLoader.js";
import {
    normalizeSortValue,
    populateCategoryOptions,
    populateSortOptions,
} from "../bookFilters.js";

const ADMIN_PAGE_SIZE = 20;

let books = [];
let authors = [];
let categories = [];

let savedBookIds = new Set();
let bookMeta = { page: 1, limit: ADMIN_PAGE_SIZE, totalItems: 0, totalPages: 1 };
let bookFilterState = {
    page: 1,
    limit: ADMIN_PAGE_SIZE,
    search: "",
    category: "",
    sort: "created_at:DESC",
    status: "",
};
let booksRequestNumber = 0;
let editingBookId = null;
let editingAuthorId = null;
let editingCategoryId = null;
let authorFilterState = { status: "ACTIVE", search: "" };
let categoryFilterState = { status: "ACTIVE", search: "" };

function element(id) {
    return document.getElementById(id);
}

/* =========================================================
   GENERIC HELPERS
========================================================= */

function getId(item, snakeCaseKey) {
    if (!item || typeof item !== "object") {
        return null;
    }

    return item[snakeCaseKey] ?? item.id ?? null;
}

function getBookId(book) {
    return getId(book, "book_id");
}

function getAuthorId(author) {
    return getId(author, "author_id");
}

function getCategoryId(category) {
    return getId(category, "category_id");
}

function normalizeArray(response, key) {
    const values = response?.data?.[key];

    return Array.isArray(values)
        ? values
        : [];
}

function normalizeResource(response, key) {
    return response?.data?.[key] ?? null;
}

function getBookPublicationDate(book) {
    return (
        book?.publication_date ??
        book?.publicationDate ??
        null
    );
}

function getBookCoverPath(book) {
    return (
        book?.cover_path ??
        book?.coverPath ??
        ""
    );
}

function getBookTitle(book) {
    return typeof book?.title === "string" &&
        book.title.trim()
        ? book.title
        : "Untitled book";
}

function getStatus(value, fallback = "DRAFT") {
    if (typeof value === "string" && value.trim()) {
        return value.trim().toUpperCase();
    }

    return fallback;
}

function getMetadataStatus(item) {
    if (
        item &&
        typeof item.is_archived === "boolean" &&
        item.is_archived
    ) {
        return "ARCHIVED";
    }

    return getStatus(
        item?.status,
        "ACTIVE"
    );
}

function formatDate(value) {
    if (!value) {
        return "—";
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return String(value);
    }

    return date.toLocaleDateString();
}

/**
 * Returns a human-readable date string formatted for the admin table.
 * Uses en-GB or similar locale for unambiguous dates.
 */
function formatDateFull(value) {
    if (!value) return null;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return null;
    return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function friendlyError(error) {
    if (!error) {
        return "The request could not be completed. Please try again.";
    }

    if (typeof error.status !== "number") {
        return error.message ||
            "The request could not be completed. Please try again.";
    }

    if (error.status === 400) {
        return "Some information is invalid. Please check the form.";
    }

    if (error.status === 401) {
        return "Your session has expired. Please log in again.";
    }

    if (error.status === 403) {
        return "You do not have permission to perform this action.";
    }

    if (error.status === 404) {
        return "The requested content could not be found.";
    }

    if (error.status === 409) {
        return error.message || "That item already exists.";
    }

    if (error.status === 429) {
        return "Too many requests. Please wait and try again.";
    }

    if (error.status >= 500) {
        return "The server is temporarily unavailable.";
    }

    return error.message ||
        "The request could not be completed.";
}

/* =========================================================
   SVG ICON HELPERS
========================================================= */

const ICONS = {
    edit: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`,
    manage: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>`,
    view: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`,
    publish: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
    archive: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="21 8 21 21 3 21 3 8"/><rect x="1" y="3" width="22" height="5"/><line x1="10" y1="12" x2="14" y2="12"/></svg>`,
    save: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg>`,
    remove: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4h6v2"/></svg>`,
    warn: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
    danger: `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>`,
    more: `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>`,
};

/* =========================================================
   CUSTOM CONFIRM DIALOG
========================================================= */

/**
 * Shows a branded confirm dialog instead of window.confirm().
 * Returns a Promise<boolean>.
 */
function escapeHtml(text) {
    return String(text ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function showConfirmDialog({
    title,
    description,
    confirmLabel = "Confirm",
    confirmClass = "button button-primary",
    variant = "warn",
    requiredText = "",
    hideConfirm = false,
}) {
    return new Promise((resolve) => {
        const dialog = element("admin-confirm-dialog");
        if (!dialog) {
            resolve(window.confirm(title));
            return;
        }

        const iconEl = element("admin-confirm-icon");
        const titleEl = element("admin-confirm-title");
        const descEl = element("admin-confirm-desc");
        const inputWrap = element("admin-confirm-input-wrap");
        const inputEl = element("admin-confirm-input");
        const cancelBtn = element("admin-confirm-cancel");
        const okBtn = element("admin-confirm-ok");

        if (iconEl) {
            iconEl.className = `admin-confirm-icon admin-confirm-icon-${variant === "danger" ? "danger" : variant === "info" ? "info" : "warn"}`;
            iconEl.innerHTML = ICONS[variant] || ICONS.warn;
        }

        if (titleEl) titleEl.textContent = title;
        if (descEl) descEl.innerHTML = description;

        const needsTypedConfirm = Boolean(requiredText);
        if (inputWrap && inputEl) {
            inputWrap.hidden = !needsTypedConfirm;
            inputEl.value = "";
            inputEl.placeholder = requiredText || "DELETE";
        }

        if (okBtn) {
            okBtn.hidden = Boolean(hideConfirm);
            okBtn.className = confirmClass;
            okBtn.textContent = confirmLabel;
            okBtn.disabled = needsTypedConfirm;
        }
        if (cancelBtn) {
            cancelBtn.textContent = hideConfirm ? "Close" : "Cancel";
        }

        let resolved = false;

        function syncConfirmButton() {
            if (!okBtn || !needsTypedConfirm) return;
            okBtn.disabled = (inputEl?.value.trim() || "") !== requiredText;
        }

        function cleanup() {
            cancelBtn?.removeEventListener("click", onCancel);
            okBtn?.removeEventListener("click", onOk);
            inputEl?.removeEventListener("input", syncConfirmButton);
            if (inputWrap && inputEl) {
                inputWrap.hidden = true;
                inputEl.value = "";
            }
            if (okBtn) {
                okBtn.hidden = false;
                okBtn.disabled = false;
            }
            if (cancelBtn) {
                cancelBtn.textContent = "Cancel";
            }
        }

        function onOk() {
            if (resolved) return;
            if (needsTypedConfirm && (inputEl?.value.trim() || "") !== requiredText) {
                return;
            }
            resolved = true;
            cleanup();
            dialog.close();
            resolve(true);
        }

        function onCancel() {
            if (resolved) return;
            resolved = true;
            cleanup();
            dialog.close();
            resolve(false);
        }

        function onDialogCancel(e) {
            e.preventDefault();
            onCancel();
        }

        cancelBtn?.addEventListener("click", onCancel);
        okBtn?.addEventListener("click", onOk);
        if (needsTypedConfirm && inputEl) {
            inputEl.addEventListener("input", syncConfirmButton);
        }
        dialog.addEventListener("cancel", onDialogCancel, { once: true });

        dialog.showModal();
        if (needsTypedConfirm && inputEl) {
            inputEl.focus();
        } else {
            okBtn?.focus();
        }
    });
}

function showToast(message, type = "info") {
    ui.showToast(message, type);
}

function showSectionMessage(id, message) {
    const node = element(id);

    if (!node) {
        return;
    }

    node.textContent = message;
    node.hidden = !message;
}

function clearSectionMessage(id) {
    showSectionMessage(id, "");
}

function createButton(
    label,
    className,
    handler,
    disabled = false,
    iconSvg = null
) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.disabled = disabled;

    if (iconSvg) {
        const iconWrap = document.createElement("span");
        iconWrap.setAttribute("aria-hidden", "true");
        iconWrap.innerHTML = iconSvg;
        button.append(iconWrap);
    }

    const labelSpan = document.createElement("span");
    labelSpan.textContent = label;
    button.append(labelSpan);

    button.addEventListener("click", handler);
    return button;
}

/* =========================================================
   MORE (⋮) OVERFLOW MENU MANAGER
========================================================= */

let activeMoreMenuState = null;

function closeAllMoreMenus({ returnFocus = false } = {}) {
    if (!activeMoreMenuState) return;
    const { trigger, menu } = activeMoreMenuState;
    activeMoreMenuState = null;

    if (menu) {
        menu.hidden = true;
    }
    if (trigger) {
        trigger.setAttribute("aria-expanded", "false");
        if (returnFocus && trigger.isConnected) {
            trigger.focus();
        }
    }
}

function positionMoreMenu(trigger, menu) {
    const rect = trigger.getBoundingClientRect();
    const menuWidth = menu.offsetWidth || 196;
    const menuHeight = menu.offsetHeight || 160;
    const margin = 8;

    let left = rect.right - menuWidth;
    if (left < margin) {
        left = margin;
    }
    if (left + menuWidth > window.innerWidth - margin) {
        left = Math.max(margin, window.innerWidth - menuWidth - margin);
    }

    const spaceBelow = window.innerHeight - rect.bottom;
    let top = rect.bottom + 4;
    if (spaceBelow < menuHeight + margin && rect.top > menuHeight + margin) {
        top = rect.top - menuHeight - 4;
    }

    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
}

function bindGlobalMoreMenuListeners() {
    if (window.__adminMoreMenuListenersBound) return;
    window.__adminMoreMenuListenersBound = true;

    document.addEventListener("click", (event) => {
        if (!activeMoreMenuState) return;
        const { trigger, menu } = activeMoreMenuState;
        if (trigger.contains(event.target) || menu.contains(event.target)) {
            return;
        }
        closeAllMoreMenus();
    });

    document.addEventListener("keydown", (event) => {
        if (!activeMoreMenuState) return;
        if (event.key === "Escape") {
            event.preventDefault();
            closeAllMoreMenus({ returnFocus: true });
        }
    });

    window.addEventListener("scroll", () => closeAllMoreMenus(), { passive: true, capture: true });
    window.addEventListener("resize", () => closeAllMoreMenus(), { passive: true });
}

function createMoreMenuItem({ label, iconSvg, className = "admin-more-item", disabled = false, title = "", onClick }) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.role = "menuitem";
    btn.className = className;
    btn.disabled = disabled;
    if (title) btn.title = title;

    if (iconSvg) {
        const iconSpan = document.createElement("span");
        iconSpan.setAttribute("aria-hidden", "true");
        iconSpan.innerHTML = iconSvg;
        btn.append(iconSpan);
    }

    const textSpan = document.createElement("span");
    textSpan.textContent = label;
    btn.append(textSpan);

    btn.addEventListener("click", async (event) => {
        event.stopPropagation();
        closeAllMoreMenus();
        await onClick(event, { button: btn, labelSpan: textSpan });
    });

    return { button: btn, labelSpan: textSpan };
}

function createStatusBadge(status) {
    const badge = document.createElement("span");
    const normalizedStatus = String(status || "DRAFT").toLowerCase();
    badge.className = `admin-status admin-status-${normalizedStatus}`;

    // Dot indicator
    const dot = document.createElement("span");
    dot.className = "admin-status-dot";
    dot.setAttribute("aria-hidden", "true");

    // Label
    const label = document.createElement("span");
    label.className = "admin-status-label";
    const rawLabel = String(status || "DRAFT");
    label.textContent = rawLabel.charAt(0) + rawLabel.slice(1).toLowerCase();

    badge.append(dot, label);

    // Tooltip for screen readers / hover
    const tooltips = {
        DRAFT: "Draft — not visible to public readers",
        PUBLISHED: "Published — visible in the public library",
        ARCHIVED: "Archived — hidden from public library",
        ACTIVE: "Active",
    };
    const tip = tooltips[String(status || "DRAFT").toUpperCase()];
    if (tip) {
        badge.setAttribute("title", tip);
        badge.setAttribute("aria-label", tip);
    }

    return badge;
}

/* =========================================================
   TABS
========================================================= */

function bindTabs() {
    const tabs =
        document.querySelectorAll(".admin-tab");

    const contents =
        document.querySelectorAll(".tab-content");

    function activateTab(tabName) {
        tabs.forEach((tab) => {
            const active =
                tab.dataset.tab === tabName;

            tab.classList.toggle(
                "is-active",
                active
            );

            tab.setAttribute(
                "aria-selected",
                active ? "true" : "false"
            );
        });

        contents.forEach((content) => {
            const active =
                content.id === `tab-${tabName}`;

            content.classList.toggle(
                "is-active",
                active
            );

            content.hidden = !active;
        });
    }

    tabs.forEach((tab) => {
        tab.addEventListener(
            "click",
            async () => {
                const tabName =
                    tab.dataset.tab;

                if (!tabName) {
                    return;
                }

                activateTab(tabName);

                if (tabName === "books") {
                    await loadBooks();
                }

                if (tabName === "authors") {
                    await loadAuthors();
                }

                if (tabName === "categories") {
                    await loadCategories();
                }
            }
        );
    });

    // Always start with Books visible.
    activateTab("books");
}

/* =========================================================
   BOOK MANAGEMENT
========================================================= */

async function loadSavedBookIds() {
    try {
        const res = await api.get("/private-library/saved");
        const list = res?.data?.savedBooks;
        savedBookIds = new Set(Array.isArray(list) ? list.map((b) => Number(b.book_id)) : []);
    } catch (_) {
        savedBookIds = new Set();
    }
}

function hasActiveBookFilters() {
    return Boolean(
        bookFilterState.search ||
        bookFilterState.category ||
        bookFilterState.status
    );
}

function countActiveBookFilters() {
    let count = 0;
    if (bookFilterState.search) count += 1;
    if (bookFilterState.category) count += 1;
    if (bookFilterState.status) count += 1;
    if (bookFilterState.sort && bookFilterState.sort !== "created_at:DESC") count += 1;
    return count;
}

function resetAdminBookFilters() {
    bookFilterState = {
        page: 1,
        limit: bookFilterState.limit || ADMIN_PAGE_SIZE,
        search: "",
        category: "",
        sort: "created_at:DESC",
        status: "",
    };
    syncAdminFilterControls();
    updateSortHeaders();
    loadBooks();
}

function syncAdminFilterControls() {
    const searchInput = element("admin-book-search");
    if (searchInput) {
        searchInput.value = bookFilterState.search;
    }
    const categorySelect = element("admin-category-filter");
    if (categorySelect) {
        categorySelect.value = bookFilterState.category;
    }
    const sortSelect = element("admin-sort-filter");
    if (sortSelect) {
        sortSelect.value = bookFilterState.sort;
    }
    const statusSelect = element("admin-status-filter");
    if (statusSelect) {
        statusSelect.value = bookFilterState.status;
    }
    const pageSizeSelect = element("admin-page-size");
    if (pageSizeSelect) {
        pageSizeSelect.value = String(bookFilterState.limit || ADMIN_PAGE_SIZE);
    }

    const pills = document.querySelectorAll("#admin-status-pills .admin-status-pill");
    pills.forEach((pill) => {
        const isMatch = (pill.dataset.status || "") === bookFilterState.status;
        pill.classList.toggle("is-active", isMatch);
        pill.setAttribute("aria-pressed", isMatch ? "true" : "false");
    });

    const activeCount = countActiveBookFilters();
    const resetBtn = element("admin-reset-filters");
    if (resetBtn) {
        resetBtn.disabled = activeCount === 0;
    }

    const badgeEl = element("admin-filter-badge");
    if (badgeEl) {
        badgeEl.textContent = String(activeCount);
        badgeEl.hidden = activeCount === 0;
    }

    renderActiveFilterChips();
}

function renderActiveFilterChips() {
    const container = element("admin-active-filters");
    if (!container) {
        return;
    }
    container.replaceChildren();

    const chips = [];
    if (bookFilterState.search) {
        chips.push({
            label: `Search: "${bookFilterState.search}"`,
            clear: () => { bookFilterState.search = ""; bookFilterState.page = 1; },
        });
    }
    if (bookFilterState.category) {
        const matchedCat = categories.find((c) => String(getCategoryId(c)) === String(bookFilterState.category));
        chips.push({
            label: `Category: ${matchedCat?.name || bookFilterState.category}`,
            clear: () => { bookFilterState.category = ""; bookFilterState.page = 1; },
        });
    }
    if (bookFilterState.status) {
        const pretty = bookFilterState.status.charAt(0) + bookFilterState.status.slice(1).toLowerCase();
        chips.push({
            label: `Status: ${pretty}`,
            clear: () => { bookFilterState.status = ""; bookFilterState.page = 1; },
        });
    }

    if (!chips.length) {
        container.hidden = true;
        return;
    }

    container.hidden = false;
    for (const chip of chips) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "admin-filter-chip";
        btn.setAttribute("aria-label", `Remove ${chip.label}`);
        btn.textContent = `${chip.label} \u00D7`;
        btn.addEventListener("click", () => {
            chip.clear();
            syncAdminFilterControls();
            loadBooks();
        });
        container.append(btn);
    }
}

async function loadBooks() {
    const thisRequest = ++booksRequestNumber;
    clearSectionMessage("books-message");
    syncAdminFilterControls();

    const tableWrap = element("books-table-body")?.closest(".admin-table-wrap");
    if (tableWrap) {
        tableWrap.classList.add("is-loading");
        tableWrap.setAttribute("aria-busy", "true");
    }

    try {
        const [sort, order] = bookFilterState.sort.split(":");
        const params = new URLSearchParams({
            page: String(bookFilterState.page),
            limit: String(bookFilterState.limit || ADMIN_PAGE_SIZE),
            sort: sort || "created_at",
            order: order || "DESC",
        });

        if (bookFilterState.search) {
            params.set("search", bookFilterState.search);
        }
        if (bookFilterState.category) {
            params.set("category", bookFilterState.category);
        }
        if (bookFilterState.status) {
            params.set("status", bookFilterState.status);
        }

        const [response] = await Promise.all([
            api.get(`/books/manage?${params.toString()}`),
            loadSavedBookIds(),
        ]);

        if (thisRequest !== booksRequestNumber) {
            return;
        }

        books = normalizeArray(response, "books");
        const meta = response?.data?.meta;
        bookMeta = meta && typeof meta === "object"
            ? meta
            : { page: 1, limit: ADMIN_PAGE_SIZE, totalItems: books.length, totalPages: 1 };

        renderBooks();
    } catch (error) {
        if (thisRequest !== booksRequestNumber) {
            return;
        }

        books = [];
        bookMeta = { page: 1, limit: ADMIN_PAGE_SIZE, totalItems: 0, totalPages: 1 };

        renderBooks();

        showSectionMessage(
            "books-message",
            friendlyError(error)
        );
    } finally {
        if (thisRequest === booksRequestNumber && tableWrap) {
            tableWrap.classList.remove("is-loading");
            tableWrap.setAttribute("aria-busy", "false");
        }
    }
}

function renderBooks() {
    const body =
        element("books-table-body");

    const empty =
        element("books-empty");

    const table =
        body?.closest("table");

    if (!body || !empty || !table) {
        return;
    }

    closeAllMoreMenus();
    body.replaceChildren();

    const tableWrap =
        table.parentElement;

    const summaryEl = element("admin-books-summary");
    const total = Number.isFinite(Number(bookMeta?.totalItems))
        ? Number(bookMeta.totalItems)
        : books.length;
    if (summaryEl) {
        summaryEl.textContent = hasActiveBookFilters()
            ? `${total} matching book${total === 1 ? "" : "s"}`
            : `${total} manageable book${total === 1 ? "" : "s"}`;
    }

    const paginationEl = element("admin-books-pagination");
    const totalPages = Math.max(1, Number.parseInt(bookMeta?.totalPages, 10) || 1);
    const currentPage = Math.min(bookFilterState.page, totalPages);
    if (paginationEl) {
        paginationEl.hidden = totalPages <= 1;
        const prevBtn = element("admin-books-prev");
        const nextBtn = element("admin-books-next");
        const indicator = element("admin-books-page-indicator");
        if (prevBtn) prevBtn.disabled = currentPage <= 1;
        if (nextBtn) nextBtn.disabled = currentPage >= totalPages;
        if (indicator) indicator.textContent = `Page ${currentPage} of ${totalPages}`;
    }

    const emptyTitleEl = element("books-empty-title");
    const emptyMsgEl = element("books-empty-message");
    const emptyCreateBtn = element("create-book-empty-button");
    const emptyResetBtn = element("admin-empty-reset-button");

    if (!books.length) {
        tableWrap.hidden = true;
        empty.hidden = false;
        if (hasActiveBookFilters()) {
            if (emptyTitleEl) emptyTitleEl.textContent = "No matching books found";
            if (emptyMsgEl) emptyMsgEl.textContent = "No manageable books match your active search or filters.";
            if (emptyCreateBtn) emptyCreateBtn.hidden = true;
            if (emptyResetBtn) emptyResetBtn.hidden = false;
        } else {
            if (emptyTitleEl) emptyTitleEl.textContent = "No books found";
            if (emptyMsgEl) emptyMsgEl.textContent = "Create a book to begin building the public library.";
            if (emptyCreateBtn) emptyCreateBtn.hidden = false;
            if (emptyResetBtn) emptyResetBtn.hidden = true;
        }
        return;
    }

    tableWrap.hidden = false;
    empty.hidden = true;

    books.forEach((book) => {
        const row =
            document.createElement("tr");

        const titleCell = document.createElement("td");
        const titleRow = document.createElement("div");
        titleRow.className = "admin-book-title-cell";
        const thumbWrap = document.createElement("span");
        thumbWrap.className = "admin-book-thumb-wrap";
        const thumbImg = document.createElement("img");
        thumbImg.className = "admin-book-thumb";
        thumbImg.hidden = true;
        const thumbPlaceholder = document.createElement("span");
        thumbPlaceholder.className = "admin-book-thumb-placeholder";
        thumbPlaceholder.setAttribute("aria-hidden", "true");
        thumbPlaceholder.innerHTML = `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>`;
        thumbWrap.append(thumbImg, thumbPlaceholder);

        const rowBookId = getBookId(book);
        const titleBody = document.createElement("div");
        titleBody.className = "admin-book-title-body";
        const titleBtn = document.createElement("button");
        titleBtn.type = "button";
        titleBtn.className = "admin-book-title-link";
        titleBtn.textContent = getBookTitle(book);
        titleBtn.title = `Manage "${getBookTitle(book)}"`;
        titleBtn.addEventListener("click", () => openManageBook(rowBookId));
        titleBody.append(titleBtn);

        const bookAuthors = Array.isArray(book.authors) ? book.authors : [];
        const bookCategories = Array.isArray(book.categories) ? book.categories : [];
        if (bookAuthors.length || bookCategories.length || book.file_format) {
            const metaRow = document.createElement("div");
            metaRow.className = "admin-book-title-meta";
            for (const author of bookAuthors.slice(0, 2)) {
                if (author?.name) {
                    const badge = document.createElement("span");
                    badge.className = "admin-book-badge";
                    badge.textContent = author.name;
                    metaRow.append(badge);
                }
            }
            for (const category of bookCategories.slice(0, 2)) {
                if (category?.name) {
                    const badge = document.createElement("button");
                    badge.type = "button";
                    badge.className = "admin-book-badge admin-book-badge-category admin-book-badge-interactive";
                    badge.textContent = category.name;
                    badge.title = `Filter by category: ${category.name}`;
                    badge.addEventListener("click", () => {
                        bookFilterState.category = String(category.category_id);
                        bookFilterState.page = 1;
                        syncAdminFilterControls();
                        loadBooks();
                    });
                    metaRow.append(badge);
                }
            }
            if (book.file_format) {
                const fmtBadge = document.createElement("span");
                fmtBadge.className = "admin-book-badge admin-book-badge-format";
                fmtBadge.textContent = String(book.file_format).toUpperCase();
                metaRow.append(fmtBadge);
            }
            titleBody.append(metaRow);
        }

        titleRow.append(thumbWrap, titleBody);
        titleCell.append(titleRow);
        loadCoverIntoElements(thumbImg, thumbPlaceholder, {
            coverPath: getBookCoverPath(book),
            fallbackApiPath: rowBookId ? `/books/${encodeURIComponent(String(rowBookId))}/cover` : "",
            altText: `Cover for ${getBookTitle(book)}`,
        });

        const status =
            getStatus(
                book.status,
                "DRAFT"
            );

        const statusCell =
            document.createElement("td");
        statusCell.dataset.label = "Status";

        statusCell.append(
            createStatusBadge(status)
        );

        const dateCell =
            document.createElement("td");
        dateCell.dataset.label = "Published";
        dateCell.className = "admin-date-cell";

        const pubDate = getBookPublicationDate(book);
        const formattedPubDate = formatDateFull(pubDate);
        const createdAt = book?.created_at ?? book?.createdAt ?? null;
        const formattedCreatedDate = formatDateFull(createdAt);

        if (formattedPubDate) {
            const dateLabel = document.createElement("span");
            dateLabel.className = "admin-date-label";
            dateLabel.textContent = status === "DRAFT" ? "Target date" : "Published";
            const dateValue = document.createElement("span");
            dateValue.className = "admin-date-value";
            dateValue.textContent = formattedPubDate;
            dateCell.append(dateLabel, dateValue);
        } else if (formattedCreatedDate) {
            const dateLabel = document.createElement("span");
            dateLabel.className = "admin-date-label";
            dateLabel.textContent = status === "DRAFT" ? "Draft created" : "Created";
            const dateValue = document.createElement("span");
            dateValue.className = "admin-date-value";
            dateValue.textContent = formattedCreatedDate;
            dateCell.append(dateLabel, dateValue);
        } else {
            const dateNone = document.createElement("span");
            dateNone.className = "admin-date-none";
            dateNone.textContent = "\u2014";
            dateCell.append(dateNone);
        }

        const actionsCell =
            document.createElement("td");

        actionsCell.className =
            "admin-actions-cell";

        const actionGroup =
            document.createElement("div");

        actionGroup.className =
            "admin-action-group";

        const bookId =
            getBookId(book);

        actionGroup.append(
            createButton(
                "Edit",
                "button button-secondary button-small admin-action-btn",
                () => openEditBookModal(book),
                false,
                ICONS.edit
            ),
            createButton(
                "Manage content",
                "button button-primary button-small admin-action-btn",
                () => openManageBook(bookId),
                false,
                ICONS.manage
            )
        );

        if (
            status === "DRAFT" ||
            status === "ARCHIVED"
        ) {
            bindGlobalMoreMenuListeners();

            actionGroup.append(
                createButton(
                    "Publish",
                    "button button-success button-small admin-action-btn",
                    (event) => publishBook(bookId, getBookTitle(book), event.currentTarget),
                    false,
                    ICONS.publish
                )
            );

            const moreWrap = document.createElement("div");
            moreWrap.className = "admin-more-wrap";

            const moreTrigger = document.createElement("button");
            moreTrigger.type = "button";
            moreTrigger.className = "admin-more-trigger";
            moreTrigger.setAttribute("aria-haspopup", "menu");
            moreTrigger.setAttribute("aria-expanded", "false");
            moreTrigger.setAttribute("aria-label", `More actions for ${getBookTitle(book)}`);
            moreTrigger.title = "More actions";
            moreTrigger.innerHTML = ICONS.more;

            const moreMenu = document.createElement("div");
            moreMenu.className = "admin-more-menu";
            moreMenu.setAttribute("role", "menu");
            moreMenu.setAttribute("aria-label", `Actions for ${getBookTitle(book)}`);
            moreMenu.hidden = true;

            const deleteItem = createMoreMenuItem({
                label: "Delete Permanently",
                iconSvg: ICONS.remove,
                className: "admin-more-item admin-more-item-danger",
                title: "Permanently delete this book and its files",
                onClick: () => deleteBookPermanently(book, moreTrigger),
            });

            moreMenu.append(deleteItem.button);

            moreTrigger.addEventListener("click", (event) => {
                event.stopPropagation();
                const isOpen = activeMoreMenuState?.trigger === moreTrigger;
                closeAllMoreMenus();
                if (isOpen) return;

                moreMenu.hidden = false;
                moreTrigger.setAttribute("aria-expanded", "true");
                activeMoreMenuState = { trigger: moreTrigger, menu: moreMenu };
                positionMoreMenu(moreTrigger, moreMenu);

                const firstEnabled = moreMenu.querySelector('[role="menuitem"]:not([hidden]):not(:disabled)');
                firstEnabled?.focus();
            });

            moreMenu.addEventListener("keydown", (event) => {
                const items = Array.from(
                    moreMenu.querySelectorAll('[role="menuitem"]:not([hidden]):not(:disabled)')
                );
                if (!items.length) return;
                const currentIdx = items.indexOf(document.activeElement);

                if (event.key === "ArrowDown") {
                    event.preventDefault();
                    items[(currentIdx + 1) % items.length].focus();
                } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    items[(currentIdx - 1 + items.length) % items.length].focus();
                } else if (event.key === "Home") {
                    event.preventDefault();
                    items[0].focus();
                } else if (event.key === "End") {
                    event.preventDefault();
                    items[items.length - 1].focus();
                } else if (event.key === "Tab") {
                    closeAllMoreMenus();
                }
            });

            moreWrap.append(moreTrigger, moreMenu);
            actionGroup.append(moreWrap);
        }

        if (status === "PUBLISHED") {
            bindGlobalMoreMenuListeners();

            const moreWrap = document.createElement("div");
            moreWrap.className = "admin-more-wrap";

            const moreTrigger = document.createElement("button");
            moreTrigger.type = "button";
            moreTrigger.className = "admin-more-trigger";
            moreTrigger.setAttribute("aria-haspopup", "menu");
            moreTrigger.setAttribute("aria-expanded", "false");
            moreTrigger.setAttribute("aria-label", `More actions for ${getBookTitle(book)}`);
            moreTrigger.title = "More actions";
            moreTrigger.innerHTML = ICONS.more;

            const moreMenu = document.createElement("div");
            moreMenu.className = "admin-more-menu";
            moreMenu.setAttribute("role", "menu");
            moreMenu.setAttribute("aria-label", `Actions for ${getBookTitle(book)}`);
            moreMenu.hidden = true;

            const viewItem = createMoreMenuItem({
                label: "View book",
                iconSvg: ICONS.view,
                onClick: () => {
                    window.location.assign(`book.html?id=${encodeURIComponent(String(bookId))}`);
                },
            });

            const idNum = Number(bookId);
            const isSaved = savedBookIds.has(idNum);

            const saveItem = createMoreMenuItem({
                label: isSaved ? "Saved to My Library" : "Save to My Library",
                iconSvg: ICONS.save,
                className: isSaved ? "admin-more-item admin-more-item-saved" : "admin-more-item",
                disabled: isSaved,
                title: isSaved ? "Already in your personal library" : "Save this book to your personal library",
                onClick: async () => {
                    if (savedBookIds.has(idNum) || saveItem.button.disabled) return;
                    saveItem.button.disabled = true;
                    saveItem.labelSpan.textContent = "Saving…";
                    try {
                        await api.post(`/private-library/saved/${encodeURIComponent(String(idNum))}`, {});
                        savedBookIds.add(idNum);
                        saveItem.labelSpan.textContent = "Saved to My Library";
                        saveItem.button.className = "admin-more-item admin-more-item-saved";
                        saveItem.button.disabled = true;
                        saveItem.button.title = "Already in your personal library";
                        removeItem.button.hidden = false;
                        showToast(`Saved “${getBookTitle(book)}” to your personal library.`, "success");
                    } catch (err) {
                        saveItem.labelSpan.textContent = "Save to My Library";
                        saveItem.button.disabled = false;
                        showToast(friendlyError(err), "error");
                    }
                },
            });

            const removeItem = createMoreMenuItem({
                label: "Remove from My Library",
                iconSvg: ICONS.remove,
                className: "admin-more-item admin-more-item-danger",
                title: "Remove from your personal library",
                onClick: async () => {
                    if (!savedBookIds.has(idNum) || removeItem.button.disabled) return;
                    const ok = await showConfirmDialog({
                        title: "Remove from My Library",
                        description: `Remove <strong>“${escapeHtml(getBookTitle(book))}”</strong> from your personal library?<br>The book remains published in the public catalog.`,
                        confirmLabel: "Remove",
                        confirmClass: "button button-danger",
                        variant: "warn",
                    });
                    if (!ok) return;
                    removeItem.button.disabled = true;
                    removeItem.labelSpan.textContent = "Removing…";
                    try {
                        await api.delete(`/private-library/saved/${encodeURIComponent(String(idNum))}`);
                        savedBookIds.delete(idNum);
                        saveItem.labelSpan.textContent = "Save to My Library";
                        saveItem.button.className = "admin-more-item";
                        saveItem.button.disabled = false;
                        saveItem.button.title = "Save this book to your personal library";
                        removeItem.button.hidden = true;
                        showToast(`Removed “${getBookTitle(book)}” from your personal library.`, "info");
                    } catch (err) {
                        showToast(friendlyError(err), "error");
                    } finally {
                        removeItem.labelSpan.textContent = "Remove from My Library";
                        removeItem.button.disabled = false;
                    }
                },
            });
            removeItem.button.hidden = !isSaved;

            const divider = document.createElement("div");
            divider.className = "admin-more-divider";
            divider.setAttribute("role", "separator");

            const archiveItem = createMoreMenuItem({
                label: "Archive",
                iconSvg: ICONS.archive,
                className: "admin-more-item admin-more-item-warning",
                onClick: () => archiveBook(bookId, getBookTitle(book), moreTrigger),
            });

            moreMenu.append(
                viewItem.button,
                saveItem.button,
                removeItem.button,
                divider,
                archiveItem.button
            );

            moreTrigger.addEventListener("click", (event) => {
                event.stopPropagation();
                const isOpen = activeMoreMenuState?.trigger === moreTrigger;
                closeAllMoreMenus();
                if (isOpen) return;

                moreMenu.hidden = false;
                moreTrigger.setAttribute("aria-expanded", "true");
                activeMoreMenuState = { trigger: moreTrigger, menu: moreMenu };
                positionMoreMenu(moreTrigger, moreMenu);

                const firstEnabled = moreMenu.querySelector('[role="menuitem"]:not([hidden]):not(:disabled)');
                firstEnabled?.focus();
            });

            moreMenu.addEventListener("keydown", (event) => {
                const items = Array.from(
                    moreMenu.querySelectorAll('[role="menuitem"]:not([hidden]):not(:disabled)')
                );
                if (!items.length) return;
                const currentIdx = items.indexOf(document.activeElement);

                if (event.key === "ArrowDown") {
                    event.preventDefault();
                    items[(currentIdx + 1) % items.length].focus();
                } else if (event.key === "ArrowUp") {
                    event.preventDefault();
                    items[(currentIdx - 1 + items.length) % items.length].focus();
                } else if (event.key === "Home") {
                    event.preventDefault();
                    items[0].focus();
                } else if (event.key === "End") {
                    event.preventDefault();
                    items[items.length - 1].focus();
                } else if (event.key === "Tab") {
                    closeAllMoreMenus();
                }
            });

            moreWrap.append(moreTrigger, moreMenu);
            actionGroup.append(moreWrap);
        }

        actionsCell.append(
            actionGroup
        );

        row.append(
            titleCell,
            statusCell,
            dateCell,
            actionsCell
        );

        body.append(row);
    });
}

function openCreateBookModal() {
    editingBookId = null;

    const form =
        element("book-form");

    form.reset();

    element("book-id").value = "";

    element("book-dialog-title").textContent =
        "Create book";

    element("book-dialog").showModal();

    element("book-title").focus();
}

function openEditBookModal(book) {
    editingBookId =
        getBookId(book);

    const publicationDate =
        getBookPublicationDate(book);

    element("book-dialog-title").textContent =
        "Edit book details";

    element("book-id").value =
        String(editingBookId ?? "");

    element("book-title").value =
        getBookTitle(book);

    element("book-description").value =
        typeof book?.description === "string"
            ? book.description
            : "";

    element("book-cover-path").value =
        getBookCoverPath(book) || (editingBookId ? `/api/books/${editingBookId}/cover` : "");

    element("book-publication-date").value =
        publicationDate
            ? String(publicationDate).slice(0, 10)
            : "";

    element("book-dialog").showModal();

    element("book-title").focus();
}

function closeBookModal() {
    const dialog =
        element("book-dialog");

    if (dialog?.open) {
        dialog.close();
    }

    editingBookId = null;

    element("book-form")?.reset();
}

async function saveBook(event) {
    event.preventDefault();

    const title =
        element("book-title")
            .value
            .trim();

    const description =
        element("book-description")
            .value
            .trim();

    const coverPath =
        element("book-cover-path")
            .value
            .trim();

    const publicationDate =
        element("book-publication-date")
            .value || null;

    if (!title) {
        showToast(
            "Book title is required.",
            "error"
        );

        element("book-title").focus();

        return;
    }

    const payload = {
        title,
        description,
        coverPath,
        publicationDate
    };

    const submitButton =
        element("book-form")
            .querySelector(
                'button[type="submit"]'
            );

    submitButton.disabled = true;

    try {
        if (editingBookId) {
            await api.put(
                `/books/${encodeURIComponent(
                    String(editingBookId)
                )}`,
                payload
            );

            showToast(
                "Book updated successfully.",
                "success"
            );
        } else {
            await api.post(
                "/books",
                payload
            );

            showToast(
                "Book created successfully.",
                "success"
            );
        }

        closeBookModal();

        await loadBooks();
    } catch (error) {
        const archivedCat = error?.payload?.data?.archivedCategory;
        if (error?.status === 409 && error?.payload?.code === "CATEGORY_ARCHIVED_EXISTS" && archivedCat) {
            const shouldRestore = await showConfirmDialog({
                title: "Archived category exists",
                description: `An archived category named <strong>“${escapeHtml(archivedCat.name)}”</strong> already exists. Would you like to restore it to Active categories instead?`,
                confirmLabel: "Restore Category",
                confirmClass: "button button-success",
                variant: "info",
            });
            if (shouldRestore) {
                try {
                    await api.patch(`/categories/${encodeURIComponent(String(getCategoryId(archivedCat)))}/restore`);
                    closeCategoryModal();
                    showToast(`Category "${archivedCat.name}" restored.`, "success");
                    await loadCategories();
                } catch (restoreErr) {
                    showToast(friendlyError(restoreErr), "error");
                }
            }
        } else {
            showToast(
                friendlyError(error),
                "error"
            );
        }
    } finally {
        submitButton.disabled = false;
    }
}

async function publishBook(bookId, bookTitle, triggerButton = null) {
    if (!bookId) {
        showToast("Invalid book ID.", "error");
        return;
    }
    if (triggerButton?.disabled) return;

    const displayTitle = bookTitle || "this book";
    const confirmed = await showConfirmDialog({
        title: "Publish book",
        description: `Publish <strong>\u201c${escapeHtml(displayTitle)}\u201d</strong>? It will become visible to all readers in the public library.`,
        confirmLabel: "Publish",
        confirmClass: "button button-success",
        variant: "info",
    });

    if (!confirmed) return;

    if (triggerButton) triggerButton.disabled = true;
    try {
        await api.patch(
            `/books/${encodeURIComponent(String(bookId))}/publish`
        );

        showToast("Book published successfully.", "success");
        await loadBooks();
    } catch (error) {
        showToast(friendlyError(error), "error");
    } finally {
        if (triggerButton?.isConnected) triggerButton.disabled = false;
    }
}

async function archiveBook(bookId, bookTitle, triggerButton = null) {
    if (!bookId) {
        showToast("Invalid book ID.", "error");
        return;
    }
    if (triggerButton?.disabled) return;

    const displayTitle = bookTitle || "this book";
    const confirmed = await showConfirmDialog({
        title: "Archive book",
        description: `Archive <strong>\u201c${escapeHtml(displayTitle)}\u201d</strong>? It will be hidden from the public library. You can re-publish it at any time.`,
        confirmLabel: "Archive",
        confirmClass: "button button-warning",
        variant: "warn",
    });

    if (!confirmed) return;

    if (triggerButton) triggerButton.disabled = true;
    try {
        await api.patch(
            `/books/${encodeURIComponent(String(bookId))}/archive`
        );

        showToast("Book archived successfully.", "success");
        await loadBooks();
    } catch (error) {
        showToast(friendlyError(error), "error");
    } finally {
        if (triggerButton?.isConnected) triggerButton.disabled = false;
    }
}

async function deleteBookPermanently(book, triggerButton = null) {
    const bookId = getBookId(book);
    if (!bookId) {
        showToast("Invalid book ID.", "error");
        return;
    }
    if (triggerButton?.disabled) return;

    const status = getStatus(book?.status, "DRAFT");
    if (status !== "DRAFT" && status !== "ARCHIVED") {
        showToast("Published books must be archived before permanent deletion.", "error");
        return;
    }

    const displayTitle = getBookTitle(book);
    const statusLabel = status.charAt(0) + status.slice(1).toLowerCase();

    const confirmed = await showConfirmDialog({
        title: "Delete book permanently",
        description: `This action <strong>cannot be undone</strong>. It will permanently delete the book record, chapters, metadata, and associated files.<span class="admin-confirm-meta"><strong>Book:</strong> ${escapeHtml(displayTitle)}<br><strong>Current status:</strong> ${escapeHtml(statusLabel)}</span>`,
        confirmLabel: "Delete Permanently",
        confirmClass: "button button-danger",
        variant: "danger",
        requiredText: "DELETE",
    });

    if (!confirmed) return;

    if (triggerButton) triggerButton.disabled = true;
    try {
        await api.delete(
            `/books/${encodeURIComponent(String(bookId))}`
        );

        if (books.length <= 1 && bookFilterState.page > 1) {
            bookFilterState.page -= 1;
        }

        showToast(`“${displayTitle}” was permanently deleted.`, "success");
        await loadBooks();
    } catch (error) {
        showToast(friendlyError(error), "error");
    } finally {
        if (triggerButton?.isConnected) triggerButton.disabled = false;
    }
}

function openManageBook(bookId) {
    const numericId =
        Number(bookId);

    if (
        !Number.isSafeInteger(numericId) ||
        numericId < 1
    ) {
        showToast(
            "Invalid book ID.",
            "error"
        );

        return;
    }

    const url =
        new URL(
            "admin-book.html",
            window.location.href
        );

    url.searchParams.set(
        "id",
        String(numericId)
    );

    window.location.assign(
        url.href
    );
}

/* =========================================================
   AUTHOR MANAGEMENT
========================================================= */

async function loadAuthors() {
    clearSectionMessage(
        "authors-message"
    );

    try {
        const response =
            await api.get("/authors?includeArchived=true");

        authors =
            normalizeArray(
                response,
                "authors"
            );

        renderAuthors();
    } catch (error) {
        authors = [];

        renderAuthors();

        showSectionMessage(
            "authors-message",
            friendlyError(error)
        );
    }
}

function createEntityMoreMenu(entityLabel, onDelete) {
    bindGlobalMoreMenuListeners();

    const moreWrap = document.createElement("div");
    moreWrap.className = "admin-more-wrap";

    const moreTrigger = document.createElement("button");
    moreTrigger.type = "button";
    moreTrigger.className = "admin-more-trigger";
    moreTrigger.setAttribute("aria-haspopup", "menu");
    moreTrigger.setAttribute("aria-expanded", "false");
    moreTrigger.setAttribute("aria-label", `More actions for ${entityLabel}`);
    moreTrigger.title = "More actions";
    moreTrigger.innerHTML = ICONS.more;

    const moreMenu = document.createElement("div");
    moreMenu.className = "admin-more-menu";
    moreMenu.setAttribute("role", "menu");
    moreMenu.setAttribute("aria-label", `Actions for ${entityLabel}`);
    moreMenu.hidden = true;

    const deleteItem = createMoreMenuItem({
        label: "Delete Permanently",
        iconSvg: ICONS.remove,
        className: "admin-more-item admin-more-item-danger",
        title: `Permanently delete ${entityLabel}`,
        onClick: () => onDelete(moreTrigger),
    });

    moreMenu.append(deleteItem.button);

    moreTrigger.addEventListener("click", (event) => {
        event.stopPropagation();
        const isOpen = activeMoreMenuState?.trigger === moreTrigger;
        closeAllMoreMenus();
        if (isOpen) return;

        moreMenu.hidden = false;
        moreTrigger.setAttribute("aria-expanded", "true");
        activeMoreMenuState = { trigger: moreTrigger, menu: moreMenu };
        positionMoreMenu(moreTrigger, moreMenu);

        const firstEnabled = moreMenu.querySelector('[role="menuitem"]:not([hidden]):not(:disabled)');
        firstEnabled?.focus();
    });

    moreMenu.addEventListener("keydown", (event) => {
        const items = Array.from(
            moreMenu.querySelectorAll('[role="menuitem"]:not([hidden]):not(:disabled)')
        );
        if (!items.length) return;
        const currentIdx = items.indexOf(document.activeElement);

        if (event.key === "ArrowDown") {
            event.preventDefault();
            items[(currentIdx + 1) % items.length].focus();
        } else if (event.key === "ArrowUp") {
            event.preventDefault();
            items[(currentIdx - 1 + items.length) % items.length].focus();
        } else if (event.key === "Home") {
            event.preventDefault();
            items[0].focus();
        } else if (event.key === "End") {
            event.preventDefault();
            items[items.length - 1].focus();
        } else if (event.key === "Tab") {
            closeAllMoreMenus();
        }
    });

    moreWrap.append(moreTrigger, moreMenu);
    return moreWrap;
}

function updateMetaStatusPills(containerId, items, activeStatus) {
    const activeCount = items.filter((item) => getMetadataStatus(item) === "ACTIVE").length;
    const archivedCount = items.filter((item) => getMetadataStatus(item) === "ARCHIVED").length;
    const totalCount = items.length;

    document.querySelectorAll(`#${containerId} .admin-status-pill`).forEach((pill) => {
        const st = pill.dataset.status || "";
        const isActive = st === activeStatus;
        pill.classList.toggle("is-active", isActive);
        pill.setAttribute("aria-pressed", isActive ? "true" : "false");
        if (st === "ACTIVE") pill.textContent = `Active (${activeCount})`;
        else if (st === "ARCHIVED") pill.textContent = `Archived (${archivedCount})`;
        else if (st === "ALL") pill.textContent = `All (${totalCount})`;
    });
}

function renderAuthors() {
    const body = element("authors-table-body");
    const empty = element("authors-empty");
    const table = body?.closest("table");
    if (!body || !empty || !table) return;

    closeAllMoreMenus();
    body.replaceChildren();
    const tableWrap = table.parentElement;

    updateMetaStatusPills("authors-status-pills", authors, authorFilterState.status);

    const searchQ = authorFilterState.search.trim().toLowerCase();
    const filteredAuthors = authors.filter((author) => {
        const st = getMetadataStatus(author);
        if (authorFilterState.status !== "ALL" && st !== authorFilterState.status) {
            return false;
        }
        if (searchQ && !String(author?.name || "").toLowerCase().includes(searchQ)) {
            return false;
        }
        return true;
    });

    const authorsSummary = element("authors-summary");
    if (authorsSummary) {
        authorsSummary.textContent = `${filteredAuthors.length} author${filteredAuthors.length === 1 ? "" : "s"} shown`;
    }

    if (!filteredAuthors.length) {
        tableWrap.hidden = true;
        empty.hidden = false;
        return;
    }

    tableWrap.hidden = false;
    empty.hidden = true;

    filteredAuthors.forEach((author) => {
        const row = document.createElement("tr");
        const authorName = typeof author?.name === "string" ? author.name : "Unnamed author";

        const nameCell = document.createElement("td");
        nameCell.textContent = authorName;

        const status = getMetadataStatus(author);
        const statusCell = document.createElement("td");
        statusCell.append(createStatusBadge(status));

        const actionsCell = document.createElement("td");
        actionsCell.className = "admin-actions-cell";

        const actionGroup = document.createElement("div");
        actionGroup.className = "admin-action-group";

        if (status === "ACTIVE") {
            actionGroup.append(
                createButton(
                    "Edit",
                    "button button-secondary button-small admin-action-btn",
                    () => openEditAuthorModal(author),
                    false,
                    ICONS.edit
                ),
                createButton(
                    "Archive",
                    "button button-warning button-small admin-action-btn",
                    (event) => archiveAuthor(author, event.currentTarget),
                    false,
                    ICONS.archive
                )
            );
        } else {
            actionGroup.append(
                createButton(
                    "Restore",
                    "button button-success button-small admin-action-btn",
                    (event) => restoreAuthor(author, event.currentTarget),
                    false,
                    ICONS.publish
                )
            );
        }

        actionGroup.append(
            createEntityMoreMenu(authorName, (triggerBtn) => deleteAuthor(author, triggerBtn))
        );

        actionsCell.append(actionGroup);
        row.append(nameCell, statusCell, actionsCell);
        body.append(row);
    });
}

function openCreateAuthorModal() {
    editingAuthorId = null;

    element("author-form").reset();

    element("author-id").value = "";

    element("author-dialog-title").textContent =
        "Create author";

    element("author-dialog").showModal();

    element("author-name").focus();
}

function openEditAuthorModal(author) {
    editingAuthorId =
        getAuthorId(author);

    element("author-dialog-title").textContent =
        "Edit author";

    element("author-id").value =
        String(editingAuthorId ?? "");

    element("author-name").value =
        typeof author?.name === "string"
            ? author.name
            : "";

    element("author-biography").value =
        typeof author?.biography === "string"
            ? author.biography
            : "";

    element("author-dialog").showModal();

    element("author-name").focus();
}

function closeAuthorModal() {
    const dialog =
        element("author-dialog");

    if (dialog?.open) {
        dialog.close();
    }

    editingAuthorId = null;

    element("author-form")?.reset();
}

async function saveAuthor(event) {
    event.preventDefault();

    const name =
        element("author-name")
            .value
            .trim();

    const biography =
        element("author-biography")
            .value
            .trim();

    if (!name) {
        showToast(
            "Author name is required.",
            "error"
        );

        element("author-name").focus();

        return;
    }

    const payload = {
        name,
        biography
    };

    const submitButton =
        element("author-form")
            .querySelector(
                'button[type="submit"]'
            );

    submitButton.disabled = true;

    try {
        if (editingAuthorId) {
            await api.put(
                `/authors/${encodeURIComponent(
                    String(editingAuthorId)
                )}`,
                payload
            );

            showToast(
                "Author updated successfully.",
                "success"
            );
        } else {
            await api.post(
                "/authors",
                payload
            );

            showToast(
                "Author created successfully.",
                "success"
            );
        }

        closeAuthorModal();

        await loadAuthors();
    } catch (error) {
        showToast(
            friendlyError(error),
            "error"
        );
    } finally {
        submitButton.disabled = false;
    }
}

async function archiveAuthor(author, triggerButton = null) {
    const authorId = typeof author === "object" ? getAuthorId(author) : author;
    const authorName = typeof author === "object" && author?.name ? author.name : "this author";
    if (!authorId) {
        showToast("Invalid author ID.", "error");
        return;
    }
    if (triggerButton?.disabled) return;

    const confirmedAuthor = await showConfirmDialog({
        title: "Archive author",
        description: `Archive <strong>“${escapeHtml(authorName)}”</strong>? They will be hidden from new book selections until restored.`,
        confirmLabel: "Archive",
        confirmClass: "button button-warning",
        variant: "warn",
    });
    if (!confirmedAuthor) return;

    if (triggerButton) triggerButton.disabled = true;
    try {
        await api.patch(`/authors/${encodeURIComponent(String(authorId))}/archive`);
        showToast(`Author "${authorName}" archived.`, "success");
        await loadAuthors();
    } catch (error) {
        showToast(friendlyError(error), "error");
    } finally {
        if (triggerButton?.isConnected) triggerButton.disabled = false;
    }
}

async function restoreAuthor(author, triggerButton = null) {
    const authorId = getAuthorId(author);
    const authorName = author?.name || "this author";
    if (!authorId) {
        showToast("Invalid author ID.", "error");
        return;
    }
    if (triggerButton?.disabled) return;

    const confirmed = await showConfirmDialog({
        title: "Restore author",
        description: `Restore <strong>“${escapeHtml(authorName)}”</strong> back to Active authors?`,
        confirmLabel: "Restore",
        confirmClass: "button button-success",
        variant: "info",
    });
    if (!confirmed) return;

    if (triggerButton) triggerButton.disabled = true;
    try {
        await api.patch(`/authors/${encodeURIComponent(String(authorId))}/restore`);
        showToast(`Author "${authorName}" restored.`, "success");
        await loadAuthors();
    } catch (error) {
        showToast(friendlyError(error), "error");
    } finally {
        if (triggerButton?.isConnected) triggerButton.disabled = false;
    }
}

function formatAssociatedBooksHtml(associatedBooks) {
    const items = associatedBooks.slice(0, 5).map(
        (b) => `<li>${escapeHtml(b?.title || "Untitled book")}</li>`
    ).join("");
    const extra = associatedBooks.length > 5
        ? `<li>…and ${associatedBooks.length - 5} more book(s)</li>`
        : "";
    return `<ul style="margin:0.45rem 0 0;padding-left:1.25rem;">${items}${extra}</ul>`;
}

async function deleteAuthor(author, triggerButton = null) {
    const authorId = getAuthorId(author);
    if (!authorId) {
        showToast("Invalid author ID.", "error");
        return;
    }
    if (triggerButton?.disabled) return;

    const authorName = typeof author?.name === "string" && author.name.trim()
        ? author.name.trim()
        : "Unnamed author";

    let associatedBooks = [];
    if (triggerButton) triggerButton.disabled = true;
    try {
        const res = await api.get(`/authors/${encodeURIComponent(String(authorId))}`);
        const fetched = res?.data?.author;
        if (Array.isArray(fetched?.associated_books)) {
            associatedBooks = fetched.associated_books;
        }
    } catch (error) {
        if (triggerButton?.isConnected) triggerButton.disabled = false;
        showToast(friendlyError(error), "error");
        return;
    } finally {
        if (triggerButton?.isConnected) triggerButton.disabled = false;
    }

    if (associatedBooks.length > 0) {
        await showConfirmDialog({
            title: "Cannot delete author",
            description: `<strong>Author:</strong> ${escapeHtml(authorName)}<br><strong>Associated books:</strong> ${associatedBooks.length}<span class="admin-confirm-meta">This author cannot be deleted because they are associated with the following book(s):${formatAssociatedBooksHtml(associatedBooks)}</span>Reassign or remove this author from those books first before deleting.`,
            variant: "warn",
            hideConfirm: true,
        });
        return;
    }

    const confirmed = await showConfirmDialog({
        title: "Delete author permanently",
        description: `This action <strong>cannot be undone</strong>. Deletion is restricted if an author is associated with existing books.<span class="admin-confirm-meta"><strong>Entity:</strong> Author<br><strong>Name:</strong> ${escapeHtml(authorName)}<br><strong>Associated books:</strong> 0</span>`,
        confirmLabel: "Delete Permanently",
        confirmClass: "button button-danger",
        variant: "danger",
        requiredText: "DELETE",
    });

    if (!confirmed) return;

    if (triggerButton) triggerButton.disabled = true;
    try {
        await api.delete(`/authors/${encodeURIComponent(String(authorId))}`);
        showToast(`Author "${authorName}" permanently deleted.`, "success");
        await loadAuthors();
    } catch (error) {
        showToast(friendlyError(error), "error");
    } finally {
        if (triggerButton?.isConnected) triggerButton.disabled = false;
    }
}

/* =========================================================
   CATEGORY MANAGEMENT
========================================================= */

async function loadCategories() {
    clearSectionMessage(
        "categories-message"
    );

    try {
        const response =
            await api.get("/categories?includeArchived=true");

        categories =
            normalizeArray(
                response,
                "categories"
            );

        const activeCategories = categories.filter(
            (cat) => getMetadataStatus(cat) === "ACTIVE"
        );
        bookFilterState.category = populateCategoryOptions(
            element("admin-category-filter"),
            activeCategories,
            bookFilterState.category
        );

        renderCategories();
    } catch (error) {
        categories = [];

        renderCategories();

        showSectionMessage(
            "categories-message",
            friendlyError(error)
        );
    }
}

function renderCategories() {
    const body = element("categories-table-body");
    const empty = element("categories-empty");
    const table = body?.closest("table");
    if (!body || !empty || !table) return;

    closeAllMoreMenus();
    body.replaceChildren();
    const tableWrap = table.parentElement;

    updateMetaStatusPills("categories-status-pills", categories, categoryFilterState.status);

    const searchQ = categoryFilterState.search.trim().toLowerCase();
    const filteredCategories = categories.filter((category) => {
        const st = getMetadataStatus(category);
        if (categoryFilterState.status !== "ALL" && st !== categoryFilterState.status) {
            return false;
        }
        if (searchQ && !String(category?.name || "").toLowerCase().includes(searchQ)) {
            return false;
        }
        return true;
    });

    const categoriesSummary = element("categories-summary");
    if (categoriesSummary) {
        categoriesSummary.textContent = `${filteredCategories.length} categor${filteredCategories.length === 1 ? "y" : "ies"} shown`;
    }

    if (!filteredCategories.length) {
        tableWrap.hidden = true;
        empty.hidden = false;
        return;
    }

    tableWrap.hidden = false;
    empty.hidden = true;

    filteredCategories.forEach((category) => {
        const row = document.createElement("tr");
        const categoryName = typeof category?.name === "string" ? category.name : "Unnamed category";

        const nameCell = document.createElement("td");
        nameCell.textContent = categoryName;

        const status = getMetadataStatus(category);
        const statusCell = document.createElement("td");
        statusCell.append(createStatusBadge(status));

        const actionsCell = document.createElement("td");
        actionsCell.className = "admin-actions-cell";

        const actionGroup = document.createElement("div");
        actionGroup.className = "admin-action-group";

        if (status === "ACTIVE") {
            actionGroup.append(
                createButton(
                    "Edit",
                    "button button-secondary button-small admin-action-btn",
                    () => openEditCategoryModal(category),
                    false,
                    ICONS.edit
                ),
                createButton(
                    "Archive",
                    "button button-warning button-small admin-action-btn",
                    (event) => archiveCategory(category, event.currentTarget),
                    false,
                    ICONS.archive
                )
            );
        } else {
            actionGroup.append(
                createButton(
                    "Restore",
                    "button button-success button-small admin-action-btn",
                    (event) => restoreCategory(category, event.currentTarget),
                    false,
                    ICONS.publish
                )
            );
        }

        actionGroup.append(
            createEntityMoreMenu(categoryName, (triggerBtn) => deleteCategory(category, triggerBtn))
        );

        actionsCell.append(actionGroup);
        row.append(nameCell, statusCell, actionsCell);
        body.append(row);
    });
}

function openCreateCategoryModal() {
    editingCategoryId = null;

    element("category-form").reset();

    element("category-id").value = "";

    element("category-dialog-title").textContent =
        "Create category";

    element("category-dialog").showModal();

    element("category-name").focus();
}

function openEditCategoryModal(category) {
    editingCategoryId =
        getCategoryId(category);

    element("category-dialog-title").textContent =
        "Edit category";

    element("category-id").value =
        String(editingCategoryId ?? "");

    element("category-name").value =
        typeof category?.name === "string"
            ? category.name
            : "";

    element("category-description").value =
        typeof category?.description === "string"
            ? category.description
            : "";

    element("category-dialog").showModal();

    element("category-name").focus();
}

function closeCategoryModal() {
    const dialog =
        element("category-dialog");

    if (dialog?.open) {
        dialog.close();
    }

    editingCategoryId = null;

    element("category-form")?.reset();
}

async function saveCategory(event) {
    event.preventDefault();

    const name =
        element("category-name")
            .value
            .trim();

    const description =
        element("category-description")
            .value
            .trim();

    if (!name) {
        showToast(
            "Category name is required.",
            "error"
        );

        element("category-name").focus();

        return;
    }

    const payload = {
        name,
        description
    };

    const submitButton =
        element("category-form")
            .querySelector(
                'button[type="submit"]'
            );

    submitButton.disabled = true;

    try {
        if (editingCategoryId) {
            await api.put(
                `/categories/${encodeURIComponent(
                    String(editingCategoryId)
                )}`,
                payload
            );

            showToast(
                "Category updated successfully.",
                "success"
            );
        } else {
            await api.post(
                "/categories",
                payload
            );

            showToast(
                "Category created successfully.",
                "success"
            );
        }

        closeCategoryModal();

        await loadCategories();
    } catch (error) {
        showToast(
            friendlyError(error),
            "error"
        );
    } finally {
        submitButton.disabled = false;
    }
}

async function archiveCategory(category, triggerButton = null) {
    const categoryId = typeof category === "object" ? getCategoryId(category) : category;
    const categoryName = typeof category === "object" && category?.name ? category.name : "this category";
    if (!categoryId) {
        showToast("Invalid category ID.", "error");
        return;
    }
    if (triggerButton?.disabled) return;

    const confirmedCategory = await showConfirmDialog({
        title: "Archive category",
        description: `Archive <strong>“${escapeHtml(categoryName)}”</strong>? It will be hidden from public filters and new book selections until restored.`,
        confirmLabel: "Archive",
        confirmClass: "button button-warning",
        variant: "warn",
    });
    if (!confirmedCategory) return;

    if (triggerButton) triggerButton.disabled = true;
    try {
        await api.patch(`/categories/${encodeURIComponent(String(categoryId))}/archive`);
        showToast(`Category "${categoryName}" archived.`, "success");
        await loadCategories();
    } catch (error) {
        showToast(friendlyError(error), "error");
    } finally {
        if (triggerButton?.isConnected) triggerButton.disabled = false;
    }
}

async function restoreCategory(category, triggerButton = null) {
    const categoryId = getCategoryId(category);
    const categoryName = category?.name || "this category";
    if (!categoryId) {
        showToast("Invalid category ID.", "error");
        return;
    }
    if (triggerButton?.disabled) return;

    const confirmed = await showConfirmDialog({
        title: "Restore category",
        description: `Restore <strong>“${escapeHtml(categoryName)}”</strong> back to Active categories?`,
        confirmLabel: "Restore",
        confirmClass: "button button-success",
        variant: "info",
    });
    if (!confirmed) return;

    if (triggerButton) triggerButton.disabled = true;
    try {
        await api.patch(`/categories/${encodeURIComponent(String(categoryId))}/restore`);
        showToast(`Category "${categoryName}" restored.`, "success");
        await loadCategories();
    } catch (error) {
        showToast(friendlyError(error), "error");
    } finally {
        if (triggerButton?.isConnected) triggerButton.disabled = false;
    }
}

async function deleteCategory(category, triggerButton = null) {
    const categoryId = getCategoryId(category);
    if (!categoryId) {
        showToast("Invalid category ID.", "error");
        return;
    }
    if (triggerButton?.disabled) return;

    const categoryName = typeof category?.name === "string" && category.name.trim()
        ? category.name.trim()
        : "Unnamed category";

    let associatedBooks = [];
    if (triggerButton) triggerButton.disabled = true;
    try {
        const res = await api.get(`/categories/${encodeURIComponent(String(categoryId))}`);
        const fetched = res?.data?.category;
        if (Array.isArray(fetched?.associated_books)) {
            associatedBooks = fetched.associated_books;
        }
    } catch (error) {
        if (triggerButton?.isConnected) triggerButton.disabled = false;
        showToast(friendlyError(error), "error");
        return;
    } finally {
        if (triggerButton?.isConnected) triggerButton.disabled = false;
    }

    if (associatedBooks.length > 0) {
        await showConfirmDialog({
            title: "Cannot delete category",
            description: `<strong>Category:</strong> ${escapeHtml(categoryName)}<br><strong>Associated books:</strong> ${associatedBooks.length}<span class="admin-confirm-meta">This category cannot be deleted because it is assigned to the following book(s):${formatAssociatedBooksHtml(associatedBooks)}</span>Reassign those books to another category or remove the category association first.`,
            variant: "warn",
            hideConfirm: true,
        });
        return;
    }

    const confirmed = await showConfirmDialog({
        title: "Delete category permanently",
        description: `This action <strong>cannot be undone</strong>. Deletion is restricted if a category is assigned to existing books.<span class="admin-confirm-meta"><strong>Entity:</strong> Category<br><strong>Name:</strong> ${escapeHtml(categoryName)}<br><strong>Associated books:</strong> 0</span>`,
        confirmLabel: "Delete Permanently",
        confirmClass: "button button-danger",
        variant: "danger",
        requiredText: "DELETE",
    });

    if (!confirmed) return;

    if (triggerButton) triggerButton.disabled = true;
    try {
        await api.delete(`/categories/${encodeURIComponent(String(categoryId))}`);
        showToast(`Category "${categoryName}" permanently deleted.`, "success");
        await loadCategories();
    } catch (error) {
        showToast(friendlyError(error), "error");
    } finally {
        if (triggerButton?.isConnected) triggerButton.disabled = false;
    }
}

function bindMetaFilters() {
    document.querySelectorAll("#authors-status-pills .admin-status-pill").forEach((pill) => {
        pill.addEventListener("click", () => {
            authorFilterState.status = pill.dataset.status || "ACTIVE";
            renderAuthors();
        });
    });
    element("authors-search")?.addEventListener("input", (event) => {
        authorFilterState.search = event.target.value || "";
        renderAuthors();
    });

    document.querySelectorAll("#categories-status-pills .admin-status-pill").forEach((pill) => {
        pill.addEventListener("click", () => {
            categoryFilterState.status = pill.dataset.status || "ACTIVE";
            renderCategories();
        });
    });
    element("categories-search")?.addEventListener("input", (event) => {
        categoryFilterState.search = event.target.value || "";
        renderCategories();
    });
}

function bindAdminBookFilters() {
    let searchDebounceTimer = null;

    element("admin-filter-toggle")?.addEventListener("click", () => {
        const panel = element("admin-book-controls");
        const toggleBtn = element("admin-filter-toggle");
        if (!panel || !toggleBtn) return;
        const willOpen = !panel.classList.contains("is-open");
        panel.classList.toggle("is-open", willOpen);
        toggleBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
    });

    document.querySelectorAll("#admin-status-pills .admin-status-pill").forEach((pill) => {
        pill.addEventListener("click", () => {
            bookFilterState.status = pill.dataset.status || "";
            bookFilterState.page = 1;
            syncAdminFilterControls();
            loadBooks();
        });
    });

    element("admin-book-search-form")?.addEventListener("submit", (event) => {
        event.preventDefault();
        if (searchDebounceTimer) {
            clearTimeout(searchDebounceTimer);
            searchDebounceTimer = null;
        }
        bookFilterState.search = (element("admin-book-search")?.value || "").trim().slice(0, 200);
        bookFilterState.page = 1;
        loadBooks();
    });

    element("admin-book-search")?.addEventListener("input", () => {
        if (searchDebounceTimer) {
            clearTimeout(searchDebounceTimer);
        }
        searchDebounceTimer = setTimeout(() => {
            const nextSearch = (element("admin-book-search")?.value || "").trim().slice(0, 200);
            if (nextSearch !== bookFilterState.search) {
                bookFilterState.search = nextSearch;
                bookFilterState.page = 1;
                loadBooks();
            }
        }, 250);
    });

    element("admin-category-filter")?.addEventListener("change", () => {
        bookFilterState.category = element("admin-category-filter")?.value || "";
        bookFilterState.page = 1;
        loadBooks();
    });

    element("admin-sort-filter")?.addEventListener("change", () => {
        const raw = element("admin-sort-filter")?.value || "created_at:DESC";
        const [sort, order] = raw.split(":");
        if (sort === "status") {
            bookFilterState.sort = `status:${String(order || "ASC").toUpperCase() === "DESC" ? "DESC" : "ASC"}`;
        } else {
            bookFilterState.sort = normalizeSortValue(sort, order);
        }
        bookFilterState.page = 1;
        updateSortHeaders();
        loadBooks();
    });

    element("admin-page-size")?.addEventListener("change", () => {
        const parsed = Number.parseInt(element("admin-page-size")?.value || "", 10);
        bookFilterState.limit = [10, 20, 50].includes(parsed) ? parsed : ADMIN_PAGE_SIZE;
        bookFilterState.page = 1;
        loadBooks();
    });

    element("admin-status-filter")?.addEventListener("change", () => {
        bookFilterState.status = element("admin-status-filter")?.value || "";
        bookFilterState.page = 1;
        loadBooks();
    });

    element("admin-reset-filters")?.addEventListener("click", resetAdminBookFilters);
    element("admin-empty-reset-button")?.addEventListener("click", resetAdminBookFilters);

    element("admin-books-prev")?.addEventListener("click", () => {
        if (bookFilterState.page > 1) {
            bookFilterState.page -= 1;
            loadBooks();
        }
    });

    element("admin-books-next")?.addEventListener("click", () => {
        const totalPages = Math.max(1, Number.parseInt(bookMeta?.totalPages, 10) || 1);
        if (bookFilterState.page < totalPages) {
            bookFilterState.page += 1;
            loadBooks();
        }
    });

    // Sortable column headers (title, status, date)
    bindSortableColumns();
}

function bindSortableColumns() {
    const sortMap = {
        "admin-th-title": "title",
        "admin-th-status": "status",
        "admin-th-date": "publication_date",
    };

    for (const [thId, sortField] of Object.entries(sortMap)) {
        const th = element(thId);
        if (!th) continue;

        th.setAttribute("role", "button");
        th.setAttribute("tabindex", "0");

        function handleSortClick() {
            const [currentField, currentOrder] = bookFilterState.sort.split(":");
            let newOrder = "ASC";
            if (currentField === sortField) {
                newOrder = currentOrder === "ASC" ? "DESC" : "ASC";
            }
            bookFilterState.sort = `${sortField}:${newOrder}`;
            bookFilterState.page = 1;
            updateSortHeaders();
            syncAdminFilterControls();
            loadBooks();
        }

        th.addEventListener("click", handleSortClick);
        th.addEventListener("keydown", (e) => {
            if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleSortClick();
            }
        });
    }

    updateSortHeaders();
}

function updateSortHeaders() {
    const sortMap = {
        "admin-th-title": "title",
        "admin-th-status": "status",
        "admin-th-date": "publication_date",
    };

    const [currentField, currentOrder] = bookFilterState.sort.split(":");

    for (const [thId, sortField] of Object.entries(sortMap)) {
        const th = element(thId);
        if (!th) continue;
        const sortIcon = th.querySelector(".admin-th-sort-icon");

        if (currentField === sortField) {
            th.setAttribute("aria-sort", currentOrder === "ASC" ? "ascending" : "descending");
            if (sortIcon) sortIcon.textContent = currentOrder === "ASC" ? "↑" : "↓";
        } else {
            th.setAttribute("aria-sort", "none");
            if (sortIcon) sortIcon.textContent = "⇅";
        }
    }
}

/* =========================================================
   MODAL BINDING
========================================================= */

function bindModalControls() {
    /* -------------------------
       BOOK
    ------------------------- */

    element("create-book-button")
        .addEventListener(
            "click",
            openCreateBookModal
        );

    element("create-book-empty-button")
        .addEventListener(
            "click",
            openCreateBookModal
        );

    element("book-form")
        .addEventListener(
            "submit",
            saveBook
        );

    element("book-cancel")
        .addEventListener(
            "click",
            closeBookModal
        );

    element("book-dialog-close")
        .addEventListener(
            "click",
            closeBookModal
        );

    element("book-dialog")
        .addEventListener(
            "cancel",
            (event) => {
                event.preventDefault();
                closeBookModal();
            }
        );

    /* -------------------------
       AUTHOR
    ------------------------- */

    element("create-author-button")
        .addEventListener(
            "click",
            openCreateAuthorModal
        );

    element("create-author-empty-button")
        .addEventListener(
            "click",
            openCreateAuthorModal
        );

    element("author-form")
        .addEventListener(
            "submit",
            saveAuthor
        );

    element("author-cancel")
        .addEventListener(
            "click",
            closeAuthorModal
        );

    element("author-dialog-close")
        .addEventListener(
            "click",
            closeAuthorModal
        );

    element("author-dialog")
        .addEventListener(
            "cancel",
            (event) => {
                event.preventDefault();
                closeAuthorModal();
            }
        );

    /* -------------------------
       CATEGORY
    ------------------------- */

    element("create-category-button")
        .addEventListener(
            "click",
            openCreateCategoryModal
        );

    element("create-category-empty-button")
        .addEventListener(
            "click",
            openCreateCategoryModal
        );

    element("category-form")
        .addEventListener(
            "submit",
            saveCategory
        );

    element("category-cancel")
        .addEventListener(
            "click",
            closeCategoryModal
        );

    element("category-dialog-close")
        .addEventListener(
            "click",
            closeCategoryModal
        );

    element("category-dialog")
        .addEventListener(
            "cancel",
            (event) => {
                event.preventDefault();
                closeCategoryModal();
            }
        );
}

/* =========================================================
   INITIALIZATION
========================================================= */

export async function init() {
    if (!auth.isAuthenticated()) {
        window.location.assign(
            "login.html"
        );

        return;
    }

    if (!auth.isAdmin()) {
        window.location.assign(
            "profile.html"
        );

        return;
    }

    const sortSelect = element("admin-sort-filter");
    populateSortOptions(sortSelect, bookFilterState.sort);
    if (sortSelect) {
        const statusAsc = document.createElement("option");
        statusAsc.value = "status:ASC";
        statusAsc.textContent = "Status (A to Z)";
        const statusDesc = document.createElement("option");
        statusDesc.value = "status:DESC";
        statusDesc.textContent = "Status (Z to A)";
        sortSelect.append(statusAsc, statusDesc);
    }
    bindAdminBookFilters();
    bindMetaFilters();
    bindTabs();
    bindModalControls();

    await loadCategories();
    await Promise.all([
        loadBooks(),
        loadAuthors(),
    ]);
}