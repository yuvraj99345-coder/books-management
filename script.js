/* ============================================================
   The Reading Room — Library Management System
   Real SQL running in the browser via sql.js (SQLite + WASM)
   ============================================================ */

let db;

const SCHEMA = `
CREATE TABLE books (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  author TEXT NOT NULL,
  call_number TEXT NOT NULL,
  copies INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE
);

CREATE TABLE loans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  book_id INTEGER NOT NULL,
  member_id INTEGER NOT NULL,
  issued_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  returned_date TEXT,
  FOREIGN KEY (book_id) REFERENCES books(id),
  FOREIGN KEY (member_id) REFERENCES members(id)
);

CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  email TEXT,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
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

let dbReady = false;
let currentUser = null;

/* Simple SHA-256 hashing via the browser's built-in Web Crypto API.
   NOTE: this is fine for a learning project running locally, but a real
   production login system needs a server, salted hashing (e.g. bcrypt/argon2),
   and HTTPS. See README.md for notes on hardening this. */
async function hashPassword(password) {
  const data = new TextEncoder().encode(password);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function initDb() {
  const SQL = await initSqlJs({
    locateFile: file => `https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/${file}`
  });
  db = new SQL.Database();
  db.run(SCHEMA);
  db.run(SEED);

  // seed a demo admin account (username: admin, password: admin123)
  const adminHash = await hashPassword('admin123');
  run(`INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, 'admin')`,
      ['admin', 'admin@readingroom.local', adminHash]);

  dbReady = true;
  document.getElementById('dbDot').classList.add('ready');
  document.getElementById('dbStatusText').textContent = 'SQLite ready (in-browser)';

  renderAll();
}

/* ---------- helpers ---------- */

function query(sql, params = []) {
  const stmt = db.prepare(sql);
  if (params.length) stmt.bind(params);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();
  return rows;
}

function run(sql, params = []) {
  db.run(sql, params);
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
}

/* ---------- tabs ---------- */

document.getElementById('tabs').addEventListener('click', e => {
  const btn = e.target.closest('.tab');
  if (!btn) return;
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  document.querySelectorAll('.panel').forEach(p => p.classList.remove('active'));
  btn.classList.add('active');
  document.getElementById('panel-' + btn.dataset.tab).classList.add('active');
});

/* ---------- render ---------- */

function renderAll() {
  renderDashboard();
  renderBooks();
  renderMembers();
  renderCirculation();
}

function renderDashboard() {
  const [{c: bookCount}] = query(`SELECT COUNT(*) AS c FROM books`);
  const [{c: memberCount}] = query(`SELECT COUNT(*) AS c FROM members`);
  const [{c: loanCount}] = query(`SELECT COUNT(*) AS c FROM loans WHERE returned_date IS NULL`);
  const [{c: overdueCount}] = query(`SELECT COUNT(*) AS c FROM loans WHERE returned_date IS NULL AND due_date < date('now')`);

  document.getElementById('statBooks').textContent = bookCount;
  document.getElementById('statMembers').textContent = memberCount;
  document.getElementById('statLoans').textContent = loanCount;
  document.getElementById('statOverdue').textContent = overdueCount;

  const activity = query(`
    SELECT l.issued_date AS date, 'Issued' AS action, b.title AS book, m.name AS member
    FROM loans l JOIN books b ON b.id=l.book_id JOIN members m ON m.id=l.member_id
    UNION ALL
    SELECT l.returned_date AS date, 'Returned' AS action, b.title AS book, m.name AS member
    FROM loans l JOIN books b ON b.id=l.book_id JOIN members m ON m.id=l.member_id
    WHERE l.returned_date IS NOT NULL
    ORDER BY date DESC LIMIT 8
  `);
  const tbody = document.querySelector('#activityTable tbody');
  tbody.innerHTML = activity.map(r => `
    <tr><td>${escapeHtml(r.date)}</td><td>${escapeHtml(r.action)}</td><td>${escapeHtml(r.book)}</td><td>${escapeHtml(r.member)}</td></tr>
  `).join('') || `<tr><td colspan="4">No activity yet.</td></tr>`;
}

function renderBooks(filter = '') {
  const like = `%${filter}%`;
  const books = query(`
    SELECT b.id, b.title, b.author, b.call_number, b.copies,
      b.copies - COALESCE((SELECT COUNT(*) FROM loans l WHERE l.book_id=b.id AND l.returned_date IS NULL),0) AS available
    FROM books b
    WHERE b.title LIKE ? OR b.author LIKE ? OR b.call_number LIKE ?
    ORDER BY b.title
  `, [like, like, like]);

  document.querySelector('#booksTable tbody').innerHTML = books.map(b => `
    <tr>
      <td>${escapeHtml(b.call_number)}</td>
      <td>${escapeHtml(b.title)}</td>
      <td>${escapeHtml(b.author)}</td>
      <td>${b.copies}</td>
      <td>${b.available}</td>
      <td><button class="link-btn" onclick="deleteBook(${b.id})">Remove</button></td>
    </tr>
  `).join('') || `<tr><td colspan="6">No books match your search.</td></tr>`;

  // refresh the issue dropdown too
  const sel = document.getElementById('issueBook');
  const available = query(`
    SELECT id, title, available FROM (
      SELECT b.id, b.title,
        b.copies - COALESCE((SELECT COUNT(*) FROM loans l WHERE l.book_id=b.id AND l.returned_date IS NULL),0) AS available
      FROM books b
    )
    WHERE available > 0
  `);
  sel.innerHTML = available.map(b => `<option value="${b.id}">${escapeHtml(b.title)} (${b.available} free)</option>`).join('')
    || `<option disabled>No copies available</option>`;
}

function renderMembers() {
  const members = query(`
    SELECT m.id, m.name, m.email,
      (SELECT COUNT(*) FROM loans l WHERE l.member_id=m.id AND l.returned_date IS NULL) AS active_loans
    FROM members m ORDER BY m.name
  `);
  document.querySelector('#membersTable tbody').innerHTML = members.map(m => `
    <tr>
      <td>${m.id}</td><td>${escapeHtml(m.name)}</td><td>${escapeHtml(m.email)}</td><td>${m.active_loans}</td>
      <td><button class="link-btn" onclick="deleteMember(${m.id})">Remove</button></td>
    </tr>
  `).join('') || `<tr><td colspan="5">No members yet.</td></tr>`;

  const sel = document.getElementById('issueMember');
  sel.innerHTML = members.map(m => `<option value="${m.id}">${escapeHtml(m.name)}</option>`).join('')
    || `<option disabled>No members registered</option>`;
}

function renderCirculation() {
  const loans = query(`
    SELECT l.id, b.title, m.name, l.issued_date, l.due_date,
      (l.due_date < date('now')) AS overdue
    FROM loans l
    JOIN books b ON b.id=l.book_id
    JOIN members m ON m.id=l.member_id
    WHERE l.returned_date IS NULL
    ORDER BY l.due_date
  `);
  document.querySelector('#loansTable tbody').innerHTML = loans.map(l => `
    <tr style="${l.overdue ? 'color:var(--rust)' : ''}">
      <td>${escapeHtml(l.title)}</td><td>${escapeHtml(l.name)}</td>
      <td>${escapeHtml(l.issued_date)}</td><td>${escapeHtml(l.due_date)}</td>
      <td><button class="link-btn" onclick="returnBook(${l.id})">Mark returned</button></td>
    </tr>
  `).join('') || `<tr><td colspan="5">No books currently on loan.</td></tr>`;
}

/* ---------- actions ---------- */

document.getElementById('bookForm').addEventListener('submit', e => {
  e.preventDefault();
  const title = document.getElementById('bookTitle').value.trim();
  const author = document.getElementById('bookAuthor').value.trim();
  const callNumber = document.getElementById('bookCallNumber').value.trim();
  const copies = parseInt(document.getElementById('bookCopies').value, 10) || 1;
  run(`INSERT INTO books (title, author, call_number, copies) VALUES (?, ?, ?, ?)`, [title, author, callNumber, copies]);
  e.target.reset();
  document.getElementById('bookCopies').value = 1;
  renderBooks();
  renderDashboard();
});

document.getElementById('bookSearch').addEventListener('input', e => renderBooks(e.target.value.trim()));

function deleteBook(id) {
  const [{c}] = query(`SELECT COUNT(*) AS c FROM loans WHERE book_id=? AND returned_date IS NULL`, [id]);
  if (c > 0) { alert('This book has copies on loan — it cannot be removed yet.'); return; }
  run(`DELETE FROM books WHERE id=?`, [id]);
  renderBooks();
  renderDashboard();
}

document.getElementById('memberForm').addEventListener('submit', e => {
  e.preventDefault();
  const name = document.getElementById('memberName').value.trim();
  const email = document.getElementById('memberEmail').value.trim();
  try {
    run(`INSERT INTO members (name, email) VALUES (?, ?)`, [name, email]);
  } catch (err) {
    alert('That email is already registered.');
    return;
  }
  e.target.reset();
  renderMembers();
  renderDashboard();
});

function deleteMember(id) {
  const [{c}] = query(`SELECT COUNT(*) AS c FROM loans WHERE member_id=? AND returned_date IS NULL`, [id]);
  if (c > 0) { alert('This member still has books on loan.'); return; }
  run(`DELETE FROM members WHERE id=?`, [id]);
  renderMembers();
  renderDashboard();
}

document.getElementById('issueForm').addEventListener('submit', e => {
  e.preventDefault();
  const bookId = document.getElementById('issueBook').value;
  const memberId = document.getElementById('issueMember').value;
  if (!bookId || !memberId) return;
  run(`INSERT INTO loans (book_id, member_id, issued_date, due_date) VALUES (?, ?, date('now'), date('now','+14 day'))`, [bookId, memberId]);
  renderBooks();
  renderMembers();
  renderCirculation();
  renderDashboard();
});

function returnBook(loanId) {
  run(`UPDATE loans SET returned_date = date('now') WHERE id=?`, [loanId]);
  renderBooks();
  renderMembers();
  renderCirculation();
  renderDashboard();
}

/* ---------- SQL console ---------- */

document.getElementById('runSql').addEventListener('click', () => {
  const sql = document.getElementById('sqlInput').value.trim();
  const out = document.getElementById('sqlResult');
  if (!sql) return;
  try {
    const results = db.exec(sql);
    if (!results.length) {
      out.innerHTML = `<p>Query executed. No rows returned.</p>`;
    } else {
      out.innerHTML = results.map(r => `
        <table>
          <thead><tr>${r.columns.map(c => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>
          <tbody>${r.values.map(row => `<tr>${row.map(v => `<td>${escapeHtml(v)}</td>`).join('')}</tr>`).join('')}</tbody>
        </table>
      `).join('<br>');
    }
    // Refresh views in case the query mutated data
    renderAll();
  } catch (err) {
    out.innerHTML = `<p class="error">Error: ${escapeHtml(err.message)}</p>`;
  }
});

/* ---------- login / register / logout ---------- */

function showApp(user) {
  currentUser = user;
  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');
  document.getElementById('userChipName').textContent = `${user.username} (${user.role})`;
  renderAll();
}

document.getElementById('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const errorEl = document.getElementById('loginError');
  errorEl.textContent = '';

  if (!dbReady) { errorEl.textContent = 'Database is still starting up — try again in a second.'; return; }

  const username = document.getElementById('loginUsername').value.trim();
  const password = document.getElementById('loginPassword').value;
  const hash = await hashPassword(password);

  const rows = query(`SELECT id, username, role, password_hash FROM users WHERE username = ?`, [username]);
  if (rows.length === 0 || rows[0].password_hash !== hash) {
    errorEl.textContent = 'Incorrect username or password.';
    return;
  }
  showApp(rows[0]);
});

document.getElementById('showRegister').addEventListener('click', () => {
  document.getElementById('loginForm').classList.add('hidden');
  document.getElementById('showRegister').classList.add('hidden');
  document.getElementById('registerForm').classList.remove('hidden');
  document.getElementById('showLogin').classList.remove('hidden');
});

document.getElementById('showLogin').addEventListener('click', () => {
  document.getElementById('registerForm').classList.add('hidden');
  document.getElementById('showLogin').classList.add('hidden');
  document.getElementById('loginForm').classList.remove('hidden');
  document.getElementById('showRegister').classList.remove('hidden');
});
document.getElementById('registerForm').addEventListener('submit', async e => {
  e.preventDefault();
  const errorEl = document.getElementById('registerError');
  errorEl.textContent = '';
  if (!dbReady) { errorEl.textContent = 'Database is still starting up — try again in a second.'; return; }

  const username = document.getElementById('regUsername').value.trim();
  const email = document.getElementById('regEmail').value.trim();
  const password = document.getElementById('regPassword').value;
  const hash = await hashPassword(password);

  try {
    run(`INSERT INTO users (username, email, password_hash, role) VALUES (?, ?, ?, 'member')`, [username, email, hash]);
  } catch (err) {
    errorEl.textContent = 'That username is already taken.';
    return;
  }
  const [user] = query(`SELECT id, username, role FROM users WHERE username = ?`, [username]);
  showApp(user);
});

document.getElementById('logoutBtn').addEventListener('click', () => {
  currentUser = null;
  document.getElementById('app').classList.add('hidden');
  document.getElementById('loginScreen').classList.remove('hidden');
  document.getElementById('loginForm').reset();
});

/* ---------- database viewer ---------- */

function renderDatabaseViewer() {
  const tables = query(`SELECT name FROM sqlite_master WHERE type='table' ORDER BY name`);
  const chips = document.getElementById('tableChips');
  chips.innerHTML = tables.map(t => `<button class="table-chip" data-table="${t.name}">${t.name}</button>`).join('');

  chips.querySelectorAll('.table-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      chips.querySelectorAll('.table-chip').forEach(c => c.classList.remove('active'));
      chip.classList.add('active');
      showTable(chip.dataset.table);
    });
  });

  // default view
  if (tables.length) {
    chips.querySelector('.table-chip').classList.add('active');
    showTable(tables[0].name);
  }
}

function showTable(name) {
  const viewer = document.getElementById('tableViewer');
  // never display raw password hashes, even in a demo
  const cols = query(`PRAGMA table_info(${name})`).map(c => c.name);
  const safeCols = cols.filter(c => c !== 'password_hash');
  const rows = query(`SELECT ${safeCols.join(', ')} FROM ${name}`);

  if (!rows.length) {
    viewer.innerHTML = `<p>No rows in <code>${escapeHtml(name)}</code> yet.</p>`;
    return;
  }
  viewer.innerHTML = `
    <table>
      <thead><tr>${safeCols.map(c => `<th>${escapeHtml(c)}</th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr>${safeCols.map(c => `<td>${escapeHtml(r[c])}</td>`).join('')}</tr>`).join('')}</tbody>
    </table>
  `;
}

// hook the Database tab into the existing render cycle
const _renderAll = renderAll;
renderAll = function () {
  _renderAll();
  if (document.getElementById('tableChips')) renderDatabaseViewer();
};

/* ---------- boot ---------- */

initDb();
