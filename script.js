/* ============================================================
   The Reading Room — Library Management System
   Real SQL running in the browser via sql.js (SQLite + WASM)
   with IndexedDB persistence
   ============================================================ */

let SQL = null;
let db = null;
let dbReady = false;
let currentUser = null;
let storageMode = 'memory';
let activeViewerTable = null;

const IDB_NAME = 'the-reading-room-db';
const IDB_VERSION = 1;
const IDB_STORE = 'sqlite';
const IDB_KEY = 'database';
const LS_FALLBACK_KEY = 'the-reading-room-sqlite-fallback';

const SCHEMA = `
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  call_number TEXT NOT NULL,
  copies INTEGER NOT NULL DEFAULT 1 CHECK (copies >= 0)
);

CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS loans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  issued_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  returned_date TEXT,
  FOREIGN KEY (book_id) REFERENCES books(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  FOREIGN KEY (member_id) REFERENCES members(id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  email TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (length(trim(username)) > 0),
  CHECK (length(password_hash) > 0),
  CHECK (role IN ('admin', 'librarian', 'member'))
);

CREATE INDEX IF NOT EXISTS idx_books_title ON books(title);
CREATE INDEX IF NOT EXISTS idx_books_author ON books(author);
CREATE INDEX IF NOT EXISTS idx_members_email ON members(email);
CREATE INDEX IF NOT EXISTS idx_loans_book ON loans(book_id);
CREATE INDEX IF NOT EXISTS idx_loans_member ON loans(member_id);
CREATE INDEX IF NOT EXISTS idx_loans_due_date ON loans(due_date);
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
`;

const SEED = `
INSERT INTO books (title, author, call_number, copies) VALUES
 ('The Hobbit', 'J.R.R. Tolkien', '823.912 TOL', 2),
 ('Silent Spring', 'Rachel Carson', '363.738 CAR', 1),
 ('Sapiens', 'Yuval Noah Harari', '909 HAR', 3);

INSERT INTO members (name, email) VALUES
 ('Asha Kapoor', 'asha.kapoor@example.com'),
 ('Marcus Lee', 'marcus.lee@example.com');

INSERT INTO loans (book_id, member_id, issued_date, due_date, returned_date) VALUES
 (1, 1, date('now','-10 day'), date('now','+4 day'), NULL);
`;

/* ---------- storage (IndexedDB with localStorage fallback) ---------- */

function openStorageDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains(IDB_STORE)) {
        idb.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

function uint8ToBase64(bytes) {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUint8(b64) {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function loadPersistedBytes() {
  try {
    const idb = await openStorageDb();
    storageMode = 'IndexedDB';
    return await new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => {
        const val = req.result;
        idb.close();
        if (val instanceof Uint8Array) resolve(val);
        else if (val instanceof ArrayBuffer) resolve(new Uint8Array(val));
        else resolve(null);
      };
      req.onerror = () => {
        idb.close();
        reject(req.error);
      };
    });
  } catch {
    try {
      const raw = localStorage.getItem(LS_FALLBACK_KEY);
      storageMode = 'localStorage';
      return raw ? base64ToUint8(raw) : null;
    } catch {
      storageMode = 'memory';
      return null;
    }
  }
}

async function savePersistedBytes(bytes) {
  try {
    const idb = await openStorageDb();
    await new Promise((resolve, reject) => {
      const tx = idb.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(bytes, IDB_KEY);
      tx.oncomplete = () => {
        idb.close();
        resolve();
      };
      tx.onerror = () => {
        idb.close();
        reject(tx.error);
      };
    });
    storageMode = 'IndexedDB';
    return true;
  } catch {
    try {
      localStorage.setItem(LS_FALLBACK_KEY, uint8ToBase64(bytes));
      storageMode = 'localStorage';
      return true;
    } catch {
      storageMode = 'memory';
      return false;
    }
  }
}

async function persistDb() {
  if (!db) return false;
  const saved = await savePersistedBytes(db.export());
  updateDbStatus(true);
  return saved;
}

/* ---------- crypto & init ---------- */

/* Simple SHA-256 hashing via the browser's built-in Web Crypto API.
   NOTE: this is for a local demo only. A production system requires a
   backend, per-user salted hashing (bcrypt/argon2), server sessions, and HTTPS. */
async function hashPassword(password) {
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error('Web Crypto API is unavailable in this context. Open index.html directly or serve over localhost/HTTPS.');
  }
  const data = new TextEncoder().encode(password);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function updateDbStatus(ready, errorMessage = '') {
  const dot = document.getElementById('dbDot');
  const text = document.getElementById('dbStatusText');
  dot.classList.remove('ready', 'error');
  if (errorMessage) {
    dot.classList.add('error');
    text.textContent = errorMessage;
    return;
  }
  if (ready) {
    dot.classList.add('ready');
    text.textContent = `SQLite ready (${storageMode})`;
  } else {
    text.textContent = 'Starting SQLite…';
  }
}

async function createSeededDatabase() {
  const nextDb = new SQL.Database();
  nextDb.run(SCHEMA);
  nextDb.run(SEED);

  const adminHash = await hashPassword('admin123');
  nextDb.run(
    `INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, 'admin')`,
    ['admin', 'admin@readingroom.local', adminHash]
  );
  return nextDb;
}

async function initDb() {
  try {
    if (typeof initSqlJs !== 'function') {
      throw new Error('sql.js script did not load. Check your internet connection and reload.');
    }

    SQL = await initSqlJs({
      locateFile: file => `https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/${file}`
    });

    const savedBytes = await loadPersistedBytes();
    if (savedBytes && savedBytes.length > 0) {
      try {
        const loaded = new SQL.Database(savedBytes);
        loaded.run('PRAGMA foreign_keys = ON;');
        loaded.exec(`SELECT name FROM sqlite_master WHERE type='table'`);
        db = loaded;
      } catch {
        db = await createSeededDatabase();
        await savePersistedBytes(db.export());
      }
    } else {
      db = await createSeededDatabase();
      await savePersistedBytes(db.export());
    }

    dbReady = true;
    updateDbStatus(true);
    renderAll();
  } catch (err) {
    dbReady = false;
    updateDbStatus(false, 'SQLite failed to load');
    const loginErr = document.getElementById('loginError');
    if (loginErr) {
      loginErr.textContent = err.message || 'Could not initialize SQLite in the browser.';
    }
  }
}

/* ---------- SQL & UI helpers ---------- */

function query(sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    if (params.length) stmt.bind(params);
    const rows = [];
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally {
    stmt.free();
  }
}

function run(sql, params = []) {
  db.run(sql, params);
}

function getTotalChanges() {
  const [{ c }] = query(`SELECT total_changes() AS c`);
  return c;
}

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function formatCell(val) {
  if (val === null || val === undefined) {
    return `<span class="null-val">NULL</span>`;
  }
  return escapeHtml(val);
}

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function showFeedback(elementId, message, type = 'success') {
  const el = document.getElementById(elementId);
  if (!el) return;
  el.textContent = message;
  el.className = `feedback ${type}`;
}

function clearFeedback(elementId) {
  const el = document.getElementById(elementId);
  if (!el) return;
  el.textContent = '';
  el.className = 'feedback hidden';
}

function safeRenderAll() {
  try {
    renderAll();
    return null;
  } catch (err) {
    return err.message || 'Schema differs from expected tables.';
  }
}

/* ---------- tabs ---------- */

document.getElementById('tabs').addEventListener('click', e => {
  const btn = e.target.closest('.tab');
  if (!btn) return;
  setActiveTab(btn.dataset.tab);
});

/* ---------- render ---------- */

function renderAll() {
  renderDashboard();
  renderBooks();
  renderMembers();
  renderCirculation();
  renderDatabaseViewer();
}

function renderDashboard() {
  const [{ c: bookCount }] = query(`SELECT COUNT(*) AS c FROM books`);
  const [{ c: memberCount }] = query(`SELECT COUNT(*) AS c FROM members`);
  const [{ c: loanCount }] = query(`SELECT COUNT(*) AS c FROM loans WHERE returned_date IS NULL`);
  const [{ c: overdueCount }] = query(`SELECT COUNT(*) AS c FROM loans WHERE returned_date IS NULL AND due_date < date('now')`);

  document.getElementById('statBooks').textContent = bookCount;
  document.getElementById('statMembers').textContent = memberCount;
  document.getElementById('statLoans').textContent = loanCount;
  document.getElementById('statOverdue').textContent = overdueCount;

  const activity = query(`
    SELECT loan_id, sort_type, date, action, book, member FROM (
      SELECT l.id AS loan_id, 1 AS sort_type, l.issued_date AS date, 'Issued' AS action, b.title AS book, m.name AS member
      FROM loans l JOIN books b ON b.id = l.book_id JOIN members m ON m.id = l.member_id
      UNION ALL
      SELECT l.id AS loan_id, 2 AS sort_type, l.returned_date AS date, 'Returned' AS action, b.title AS book, m.name AS member
      FROM loans l JOIN books b ON b.id = l.book_id JOIN members m ON m.id = l.member_id
      WHERE l.returned_date IS NOT NULL
    )
    ORDER BY date DESC, loan_id DESC, sort_type DESC
    LIMIT 8
  `);

  const tbody = document.querySelector('#activityTable tbody');
  tbody.innerHTML = activity.map(r => `
    <tr><td>${escapeHtml(r.date)}</td><td>${escapeHtml(r.action)}</td><td>${escapeHtml(r.book)}</td><td>${escapeHtml(r.member)}</td></tr>
  `).join('') || `<tr><td colspan="4">No activity yet.</td></tr>`;
}

function renderBooks(filter = document.getElementById('bookSearch').value.trim()) {
  const like = `%${filter}%`;
  const books = query(`
    SELECT b.id, b.title, b.author, b.call_number, b.copies,
      b.copies - COALESCE((SELECT COUNT(*) FROM loans l WHERE l.book_id = b.id AND l.returned_date IS NULL), 0) AS available
    FROM books b
    WHERE b.title LIKE ? OR b.author LIKE ? OR b.call_number LIKE ?
    ORDER BY b.title
  `, [like, like, like]);

  const emptyMsg = filter ? 'No books match your search.' : 'No books in the catalog yet.';
  document.querySelector('#booksTable tbody').innerHTML = books.map(b => `
    <tr>
      <td>${escapeHtml(b.call_number)}</td>
      <td>${escapeHtml(b.title)}</td>
      <td>${escapeHtml(b.author)}</td>
      <td>${b.copies}</td>
      <td>${b.available}</td>
      <td><button type="button" class="link-btn" data-action="delete-book" data-id="${b.id}">Remove</button></td>
    </tr>
  `).join('') || `<tr><td colspan="6">${emptyMsg}</td></tr>`;

  const sel = document.getElementById('issueBook');
  const prevValue = sel.value;
  const available = query(`
    SELECT id, title, available FROM (
      SELECT b.id, b.title,
        b.copies - COALESCE((SELECT COUNT(*) FROM loans l WHERE l.book_id = b.id AND l.returned_date IS NULL), 0) AS available
      FROM books b
      ORDER BY b.title
    )
    WHERE available > 0
  `);

  if (!available.length) {
    sel.innerHTML = `<option value="" disabled selected>No copies available</option>`;
  } else {
    sel.innerHTML = available.map(b =>
      `<option value="${b.id}">${escapeHtml(b.title)} (${b.available} free)</option>`
    ).join('');
    if (available.some(b => String(b.id) === prevValue)) {
      sel.value = prevValue;
    }
  }
}

function renderMembers() {
  const members = query(`
    SELECT m.id, m.name, m.email,
      (SELECT COUNT(*) FROM loans l WHERE l.member_id = m.id AND l.returned_date IS NULL) AS active_loans
    FROM members m ORDER BY m.name
  `);

  document.querySelector('#membersTable tbody').innerHTML = members.map(m => `
    <tr>
      <td>${m.id}</td><td>${escapeHtml(m.name)}</td><td>${escapeHtml(m.email)}</td><td>${m.active_loans}</td>
      <td><button type="button" class="link-btn" data-action="delete-member" data-id="${m.id}">Remove</button></td>
    </tr>
  `).join('') || `<tr><td colspan="5">No members yet.</td></tr>`;

  const sel = document.getElementById('issueMember');
  const prevValue = sel.value;
  if (!members.length) {
    sel.innerHTML = `<option value="" disabled selected>No members registered</option>`;
  } else {
    sel.innerHTML = members.map(m =>
      `<option value="${m.id}">${escapeHtml(m.name)}</option>`
    ).join('');
    if (members.some(m => String(m.id) === prevValue)) {
      sel.value = prevValue;
    }
  }
}

function renderCirculation() {
  const loans = query(`
    SELECT l.id, b.title, m.name, l.issued_date, l.due_date,
      (l.due_date < date('now')) AS overdue
    FROM loans l
    JOIN books b ON b.id = l.book_id
    JOIN members m ON m.id = l.member_id
    WHERE l.returned_date IS NULL
    ORDER BY l.due_date, l.id
  `);

  document.querySelector('#loansTable tbody').innerHTML = loans.map(l => `
    <tr style="${l.overdue ? 'color:var(--rust)' : ''}">
      <td>${escapeHtml(l.title)}</td>
      <td>${escapeHtml(l.name)}</td>
      <td>${escapeHtml(l.issued_date)}</td>
      <td>${escapeHtml(l.due_date)}${l.overdue ? '<span class="overdue-badge">Overdue</span>' : ''}</td>
      <td><button type="button" class="link-btn" data-action="return-loan" data-id="${l.id}">Mark returned</button></td>
    </tr>
  `).join('') || `<tr><td colspan="5">No books currently on loan.</td></tr>`;
}

/* ---------- actions ---------- */

async function removeRecordWithLoanCheck({ table, fkColumn, id, labelColumn, entityName, feedbackId }) {
  const numericId = Number(id);
  if (!Number.isInteger(numericId) || numericId <= 0) {
    showFeedback(feedbackId, `Invalid ${entityName} ID.`, 'error');
    return;
  }

  const rows = query(`SELECT id, ${labelColumn} AS label FROM ${table} WHERE id = ?`, [numericId]);
  if (!rows.length) {
    showFeedback(feedbackId, `${entityName[0].toUpperCase() + entityName.slice(1)} #${numericId} was not found.`, 'error');
    renderAll();
    return;
  }
  const label = rows[0].label;

  const [{ c: activeCount }] = query(
    `SELECT COUNT(*) AS c FROM loans WHERE ${fkColumn} = ? AND returned_date IS NULL`,
    [numericId]
  );
  if (activeCount > 0) {
    const noun = activeCount === 1 ? 'active loan' : 'active loans';
    showFeedback(feedbackId, `Cannot remove "${label}" — it still has ${activeCount} ${noun}.`, 'error');
    return;
  }

  run('BEGIN');
  try {
    run(`DELETE FROM loans WHERE ${fkColumn} = ? AND returned_date IS NOT NULL`, [numericId]);
    run(`DELETE FROM ${table} WHERE id = ?`, [numericId]);
    run('COMMIT');
  } catch (err) {
    run('ROLLBACK');
    showFeedback(feedbackId, `Could not remove "${label}": ${err.message}`, 'error');
    return;
  }

  await persistDb();
  renderAll();
  showFeedback(feedbackId, `Removed ${entityName} "${label}".`, 'success');
}

document.getElementById('bookForm').addEventListener('submit', async e => {
  e.preventDefault();
  clearFeedback('bookFeedback');

  const title = document.getElementById('bookTitle').value.trim();
  const author = document.getElementById('bookAuthor').value.trim();
  const callNumber = document.getElementById('bookCallNumber').value.trim();
  const copiesRaw = document.getElementById('bookCopies').value.trim();

  if (!title || !author || !callNumber) {
    showFeedback('bookFeedback', 'Please enter a title, author, and call number.', 'error');
    return;
  }

  if (!/^\d+$/.test(copiesRaw)) {
    showFeedback('bookFeedback', 'Copies must be a whole number of at least 1.', 'error');
    return;
  }

  const copies = Number(copiesRaw);
  if (copies < 1 || copies > 9999) {
    showFeedback('bookFeedback', 'Copies must be between 1 and 9999.', 'error');
    return;
  }

  try {
    run(`INSERT INTO books (title, author, call_number, copies) VALUES (?, ?, ?, ?)`, [title, author, callNumber, copies]);
  } catch (err) {
    showFeedback('bookFeedback', `Could not add book: ${err.message}`, 'error');
    return;
  }

  e.target.reset();
  document.getElementById('bookCopies').value = 1;
  document.getElementById('bookSearch').value = '';
  await persistDb();
  renderAll();
  showFeedback('bookFeedback', `Added "${title}" (${copies} ${copies === 1 ? 'copy' : 'copies'}) to the catalog.`, 'success');
});

document.getElementById('bookSearch').addEventListener('input', e => renderBooks(e.target.value.trim()));

async function deleteBook(id) {
  await removeRecordWithLoanCheck({
    table: 'books',
    fkColumn: 'book_id',
    id,
    labelColumn: 'title',
    entityName: 'book',
    feedbackId: 'bookFeedback'
  });
}

document.getElementById('memberForm').addEventListener('submit', async e => {
  e.preventDefault();
  clearFeedback('memberFeedback');

  const name = document.getElementById('memberName').value.trim();
  const email = document.getElementById('memberEmail').value.trim().toLowerCase();

  if (name.length < 2) {
    showFeedback('memberFeedback', 'Please enter a member name (at least 2 characters).', 'error');
    return;
  }

  if (!isValidEmail(email)) {
    showFeedback('memberFeedback', 'Please enter a valid email address.', 'error');
    return;
  }

  const existing = query(`SELECT id FROM members WHERE LOWER(email) = LOWER(?)`, [email]);
  if (existing.length > 0) {
    showFeedback('memberFeedback', 'That email address is already registered to a member.', 'error');
    return;
  }

  try {
    run(`INSERT INTO members (name, email) VALUES (?, ?)`, [name, email]);
  } catch (err) {
    showFeedback('memberFeedback', `Could not register member: ${err.message}`, 'error');
    return;
  }

  e.target.reset();
  await persistDb();
  renderAll();
  showFeedback('memberFeedback', `Registered member "${name}".`, 'success');
});

async function deleteMember(id) {
  await removeRecordWithLoanCheck({
    table: 'members',
    fkColumn: 'member_id',
    id,
    labelColumn: 'name',
    entityName: 'member',
    feedbackId: 'memberFeedback'
  });
}

document.getElementById('issueForm').addEventListener('submit', async e => {
  e.preventDefault();
  clearFeedback('circulationFeedback');

  const bookIdRaw = document.getElementById('issueBook').value;
  const memberIdRaw = document.getElementById('issueMember').value;
  const bookId = Number(bookIdRaw);
  const memberId = Number(memberIdRaw);

  if (!bookIdRaw || !Number.isInteger(bookId) || bookId <= 0) {
    showFeedback('circulationFeedback', 'No available books to issue right now.', 'error');
    return;
  }

  if (!memberIdRaw || !Number.isInteger(memberId) || memberId <= 0) {
    showFeedback('circulationFeedback', 'Please register a member before issuing a book.', 'error');
    return;
  }

  const books = query(`
    SELECT b.id, b.title, b.copies,
      b.copies - COALESCE((SELECT COUNT(*) FROM loans l WHERE l.book_id = b.id AND l.returned_date IS NULL), 0) AS available
    FROM books b
    WHERE b.id = ?
  `, [bookId]);

  if (!books.length) {
    showFeedback('circulationFeedback', 'Selected book no longer exists.', 'error');
    renderAll();
    return;
  }

  const book = books[0];
  if (book.available <= 0) {
    const copyMsg = book.copies === 1 ? 'its only copy is' : `all ${book.copies} copies are`;
    showFeedback('circulationFeedback', `Cannot issue "${book.title}" — ${copyMsg} currently on loan.`, 'error');
    renderAll();
    return;
  }

  const members = query(`SELECT id, name FROM members WHERE id = ?`, [memberId]);
  if (!members.length) {
    showFeedback('circulationFeedback', 'Selected member no longer exists.', 'error');
    renderAll();
    return;
  }

  const member = members[0];

  try {
    run(
      `INSERT INTO loans (book_id, member_id, issued_date, due_date) VALUES (?, ?, date('now'), date('now','+14 day'))`,
      [bookId, memberId]
    );
  } catch (err) {
    showFeedback('circulationFeedback', `Could not issue book: ${err.message}`, 'error');
    return;
  }

  const [{ due }] = query(`SELECT date('now', '+14 day') AS due`);
  await persistDb();
  renderAll();
  showFeedback('circulationFeedback', `Issued "${book.title}" to ${member.name} (due ${due}).`, 'success');
});

async function returnBook(loanId) {
  clearFeedback('circulationFeedback');
  const numericId = Number(loanId);
  if (!Number.isInteger(numericId) || numericId <= 0) {
    showFeedback('circulationFeedback', 'Invalid loan ID.', 'error');
    return;
  }

  const loans = query(`
    SELECT l.id, l.returned_date, COALESCE(b.title, 'Unknown book') AS title, COALESCE(m.name, 'Unknown member') AS name
    FROM loans l
    LEFT JOIN books b ON b.id = l.book_id
    LEFT JOIN members m ON m.id = l.member_id
    WHERE l.id = ?
  `, [numericId]);

  if (!loans.length) {
    showFeedback('circulationFeedback', `Loan #${numericId} was not found.`, 'error');
    renderAll();
    return;
  }

  const loan = loans[0];
  if (loan.returned_date !== null) {
    showFeedback('circulationFeedback', `Loan "${loan.title}" (${loan.name}) was already returned on ${loan.returned_date}.`, 'error');
    renderAll();
    return;
  }

  run(`UPDATE loans SET returned_date = date('now') WHERE id = ? AND returned_date IS NULL`, [numericId]);
  if (db.getRowsModified() !== 1) {
    showFeedback('circulationFeedback', 'This loan has already been returned.', 'error');
    renderAll();
    return;
  }

  await persistDb();
  renderAll();
  showFeedback('circulationFeedback', `Marked "${loan.title}" returned by ${loan.name}.`, 'success');
}

// Table action delegation
document.querySelector('#booksTable tbody').addEventListener('click', e => {
  const btn = e.target.closest('[data-action="delete-book"]');
  if (btn) deleteBook(btn.dataset.id);
});

document.querySelector('#membersTable tbody').addEventListener('click', e => {
  const btn = e.target.closest('[data-action="delete-member"]');
  if (btn) deleteMember(btn.dataset.id);
});

document.querySelector('#loansTable tbody').addEventListener('click', e => {
  const btn = e.target.closest('[data-action="return-loan"]');
  if (btn) returnBook(btn.dataset.id);
});

/* ---------- SQL console ---------- */

async function executeSqlConsole() {
  const sql = document.getElementById('sqlInput').value.trim();
  const out = document.getElementById('sqlResult');

  if (!sql) {
    out.innerHTML = `<p class="error">Please enter a SQL query before executing.</p>`;
    return;
  }

  try {
    const beforeChanges = getTotalChanges();
    const results = db.exec(sql);
    const afterChanges = getTotalChanges();
    const modified = afterChanges - beforeChanges;

    if (!results.length) {
      const detail = modified > 0
        ? `Query executed successfully. ${modified} ${modified === 1 ? 'row' : 'rows'} modified.`
        : 'Query executed successfully. No rows returned.';
      out.innerHTML = `<p class="success">${detail}</p>`;
    } else {
      const totalRows = results.reduce((sum, r) => sum + r.values.length, 0);
      const summary = `Returned ${totalRows} ${totalRows === 1 ? 'row' : 'rows'}${results.length > 1 ? ` across ${results.length} result sets` : ''}.`;
      out.innerHTML = `<p class="success">${summary}</p>` + results.map(r => `
        <table>
          <thead><tr>${r.columns.map(c => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>
          <tbody>${r.values.map(row => `<tr>${row.map(v => `<td>${formatCell(v)}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>
      `).join('<br>');
    }

    await persistDb();
    const renderErr = safeRenderAll();
    if (renderErr) {
      out.insertAdjacentHTML(
        'beforeend',
        `<p class="error">Note: UI panels could not refresh after schema change (${escapeHtml(renderErr)}). Use "Reset demo data" in the Database tab if needed.</p>`
      );
    }
  } catch (err) {
    out.innerHTML = `<p class="error">SQL Error: ${escapeHtml(err.message)}</p>`;
  }
}

document.getElementById('runSql').addEventListener('click', executeSqlConsole);
document.getElementById('sqlInput').addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault();
    executeSqlConsole();
  }
});

/* ---------- login / register / logout ---------- */

function setActiveTab(tabName) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tabName));
  document.querySelectorAll('.panel').forEach(p => p.classList.toggle('active', p.id === 'panel-' + tabName));
}

function showApp(user, welcomeMessage = '') {
  currentUser = user;
  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');
  document.getElementById('userChipName').textContent = `${user.username} (${user.role})`;
  setActiveTab('dashboard');
  clearFeedback('dashboardFeedback');
  clearFeedback('bookFeedback');
  clearFeedback('memberFeedback');
  clearFeedback('circulationFeedback');
  clearFeedback('dbFeedback');
  document.getElementById('resetConfirm').classList.add('hidden');
  document.getElementById('resetDbBtn').classList.remove('hidden');
  safeRenderAll();
  if (welcomeMessage) {
    showFeedback('dashboardFeedback', welcomeMessage, 'success');
  }
}

function showLoginScreen() {
  currentUser = null;
  document.getElementById('app').classList.add('hidden');
  document.getElementById('loginScreen').classList.remove('hidden');
  document.getElementById('loginForm').reset();
  document.getElementById('registerForm').reset();
  document.getElementById('loginError').textContent = '';
  document.getElementById('registerError').textContent = '';
  document.getElementById('registerForm').classList.add('hidden');
  document.getElementById('showLogin').classList.add('hidden');
  document.getElementById('loginForm').classList.remove('hidden');
  document.getElementById('showRegister').classList.remove('hidden');
}

document.getElementById('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const errorEl = document.getElementById('loginError');
  errorEl.textContent = '';

  if (!dbReady) {
    errorEl.textContent = 'Database is not ready yet — please wait or reload.';
    return;
  }

  const username = document.getElementById('loginUsername').value.trim();
  const password = document.getElementById('loginPassword').value;

  if (!username || !password) {
    errorEl.textContent = 'Please enter both username and password.';
    return;
  }

  try {
    const hash = await hashPassword(password);
    const rows = query(`SELECT id, username, role, password_hash FROM users WHERE username = ?`, [username]);
    if (rows.length === 0 || rows[0].password_hash !== hash) {
      errorEl.textContent = 'Incorrect username or password.';
      return;
    }

    document.getElementById('loginPassword').value = '';
    showApp(rows[0]);
  } catch (err) {
    errorEl.textContent = err.message || 'Sign in failed.';
  }
});

document.getElementById('showRegister').addEventListener('click', () => {
  document.getElementById('loginError').textContent = '';
  document.getElementById('registerError').textContent = '';
  document.getElementById('loginForm').classList.add('hidden');
  document.getElementById('showRegister').classList.add('hidden');
  document.getElementById('registerForm').classList.remove('hidden');
  document.getElementById('showLogin').classList.remove('hidden');
});

document.getElementById('showLogin').addEventListener('click', () => {
  document.getElementById('loginError').textContent = '';
  document.getElementById('registerError').textContent = '';
  document.getElementById('registerForm').classList.add('hidden');
  document.getElementById('showLogin').classList.add('hidden');
  document.getElementById('loginForm').classList.remove('hidden');
  document.getElementById('showRegister').classList.remove('hidden');
});

document.getElementById('registerForm').addEventListener('submit', async e => {
  e.preventDefault();
  const errorEl = document.getElementById('registerError');
  errorEl.textContent = '';

  if (!dbReady) {
    errorEl.textContent = 'Database is not ready yet — please wait or reload.';
    return;
  }

  const username = document.getElementById('regUsername').value.trim();
  const email = document.getElementById('regEmail').value.trim().toLowerCase();
  const password = document.getElementById('regPassword').value;

  if (username.length < 2) {
    errorEl.textContent = 'Username must be at least 2 characters.';
    return;
  }
  if (/\s/.test(username)) {
    errorEl.textContent = 'Username cannot contain spaces.';
    return;
  }
  if (!isValidEmail(email)) {
    errorEl.textContent = 'Please enter a valid email address.';
    return;
  }
  if (password.length < 4) {
    errorEl.textContent = 'Password must be at least 4 characters.';
    return;
  }

  const dupUsername = query(`SELECT id FROM users WHERE LOWER(username) = LOWER(?)`, [username]);
  if (dupUsername.length > 0) {
    errorEl.textContent = 'That username is already taken.';
    return;
  }

  const dupEmail = query(`SELECT id FROM users WHERE LOWER(email) = LOWER(?)`, [email]);
  if (dupEmail.length > 0) {
    errorEl.textContent = 'An account with that email already exists.';
    return;
  }

  try {
    const hash = await hashPassword(password);
    run(`INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, 'member')`, [username, email, hash]);
  } catch (err) {
    errorEl.textContent = `Could not create account: ${err.message}`;
    return;
  }

  await persistDb();
  const [user] = query(`SELECT id, username, role FROM users WHERE username = ?`, [username]);
  document.getElementById('registerForm').reset();
  showApp(user, `Account "${user.username}" created and saved to ${storageMode}.`);
});

document.getElementById('logoutBtn').addEventListener('click', showLoginScreen);

/* ---------- database viewer & reset ---------- */

function renderDatabaseViewer() {
  const tables = query(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`);
  const chips = document.getElementById('tableChips');
  const viewer = document.getElementById('tableViewer');

  if (!tables.length) {
    activeViewerTable = null;
    chips.innerHTML = '';
    viewer.innerHTML = `<p>No tables found in the database.</p>`;
    return;
  }

  if (!activeViewerTable || !tables.some(t => t.name === activeViewerTable)) {
    activeViewerTable = tables[0].name;
  }

  chips.innerHTML = tables.map(t =>
    `<button type="button" class="table-chip${t.name === activeViewerTable ? ' active' : ''}" data-table="${escapeHtml(t.name)}">${escapeHtml(t.name)}</button>`
  ).join('');

  chips.querySelectorAll('.table-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      activeViewerTable = chip.dataset.table;
      chips.querySelectorAll('.table-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      showTable(activeViewerTable);
    });
  });

  showTable(activeViewerTable);
}

function showTable(name) {
  const viewer = document.getElementById('tableViewer');
  try {
    const safeName = quoteIdent(name);
    const cols = query(`PRAGMA table_info(${safeName})`).map(c => c.name);
    // never display raw password hashes, even in a demo
    const safeCols = cols.filter(c => c !== 'password_hash');

    if (!safeCols.length) {
      viewer.innerHTML = `<p>No displayable columns in <code>${escapeHtml(name)}</code>.</p>`;
      return;
    }

    const colSql = safeCols.map(quoteIdent).join(', ');
    const rows = query(`SELECT ${colSql} FROM ${safeName}`);

    if (!rows.length) {
      viewer.innerHTML = `<p class="table-meta">0 rows in <code>${escapeHtml(name)}</code></p>`;
      return;
    }

    viewer.innerHTML = `
      <p class="table-meta">Showing ${rows.length} ${rows.length === 1 ? 'row' : 'rows'} in <code>${escapeHtml(name)}</code></p>
      <table>
        <thead><tr>${safeCols.map(c => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>
        <tbody>${rows.map(r => `<tr>${safeCols.map(c => `<td>${formatCell(r[c])}</td>`).join('')}</tr>`).join('')}</tbody>
      </table>
    `;
  } catch (err) {
    viewer.innerHTML = `<p class="error">Could not inspect table: ${escapeHtml(err.message)}</p>`;
  }
}

document.getElementById('resetDbBtn').addEventListener('click', () => {
  document.getElementById('resetDbBtn').classList.add('hidden');
  document.getElementById('resetConfirm').classList.remove('hidden');
});

document.getElementById('cancelResetBtn').addEventListener('click', () => {
  document.getElementById('resetConfirm').classList.add('hidden');
  document.getElementById('resetDbBtn').classList.remove('hidden');
});

document.getElementById('confirmResetBtn').addEventListener('click', async () => {
  if (!SQL) return;
  try {
    const prevUsername = currentUser ? currentUser.username : null;
    const nextDb = await createSeededDatabase();
    if (db) db.close();
    db = nextDb;
    await persistDb();

    document.getElementById('resetConfirm').classList.add('hidden');
    document.getElementById('resetDbBtn').classList.remove('hidden');
    document.getElementById('bookSearch').value = '';
    document.getElementById('sqlResult').innerHTML = '';
    activeViewerTable = null;

    if (prevUsername === 'admin') {
      const [adminUser] = query(`SELECT id, username, role FROM users WHERE username = 'admin'`);
      currentUser = adminUser;
      document.getElementById('userChipName').textContent = `${adminUser.username} (${adminUser.role})`;
      renderAll();
      showFeedback('dbFeedback', 'Database reset to default sample data.', 'success');
    } else {
      showLoginScreen();
      document.getElementById('loginError').textContent = 'Database reset to default sample data. Sign in with admin / admin123.';
    }
  } catch (err) {
    showFeedback('dbFeedback', `Could not reset database: ${err.message}`, 'error');
  }
});

/* ---------- boot ---------- */

initDb();
