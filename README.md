# The Reading Room — Library Management System

A small, complete real-life project using **HTML, CSS, JavaScript, and SQL**.

It's a library management system: catalog books, register members, issue and
return books, and see a live dashboard — all backed by a **real SQLite
database running in your browser** (via [sql.js](https://sql.js.org), SQLite
compiled to WebAssembly). No server, no installs, no data ever leaves your
machine.

## Features

- **Login / accounts** — sign in or create an account before using the app
  (see "Login" below)
- **Dashboard** — live counts of books, members, active loans, and overdue items
- **Books** — add books to the catalog, search, remove, see copies available
- **Members** — register members, see how many books each has on loan
- **Issue / Return** — issue a book to a member (14-day due date), mark returns
- **Database viewer** — click through every table (`books`, `members`,
  `loans`, `users`) and see the raw rows, right in the app
- **SQL Console** — run any raw SQL query directly against the live database
- Real SQL under the hood: `CREATE TABLE`, `INSERT`, `UPDATE`, `DELETE`,
  `JOIN`, `COALESCE`, subqueries, `GROUP BY`, `PRAGMA table_info` — see `schema.sql`
- Custom line-art SVG icons and a bookshelf illustration on the login
  screen — all hand-drawn in code, no external image files or stock photos

## Login

When you open `index.html` you'll land on a sign-in screen first.

- **Demo account:** username `admin`, password `admin123`
- Or click **"Create an account instead"** to register your own (stored as
  `role = 'member'`)
- Passwords are hashed with SHA-256 (via the browser's built-in Web Crypto
  API) before being stored in the `users` table — never in plain text
- ⚠️ **This is a demo-level login for learning purposes**, not
  production security: everything runs in one browser tab with no server,
  so there's no real protection against someone reading the in-memory
  database via the browser console. For a real deployment you'd move
  authentication to a backend with salted password hashing (bcrypt/argon2),
  sessions or JWTs, and HTTPS.

## How to run it

No build step, no server required.

1. Unzip the project.
2. Open `index.html` in any modern browser (Chrome, Firefox, Edge, Safari) —
   just double-click it, or right-click → "Open with" your browser.
3. That's it. The database initializes automatically with a few sample
   books and members already loaded.

> Requires an internet connection on first load only, since it fetches the
> sql.js WebAssembly library and fonts from a CDN. After that, everything
> runs locally in your browser tab.

**Note:** the data resets every time you reload the page (it lives in
memory, like a fresh database each session), including any accounts you
register. This keeps the project simple and dependency-free. If you want
the data to persist, see "Next steps" below.

## How to see the database

There are two ways, both built into the app once you're logged in:

1. **Database tab** — click **Database** in the nav bar. It lists every
   table (`books`, `members`, `loans`, `users`) as a clickable chip; click
   one to see all its rows in a plain table. (Password hashes are hidden
   here on purpose — even in a demo, it's good habit not to display them.)
2. **SQL Console tab** — click **SQL Console** and type any query, e.g.:
   ```sql
   SELECT * FROM books;
   SELECT * FROM loans WHERE returned_date IS NULL;
   SELECT username, role, created_at FROM users;
   ```
   Press **Execute** and the result renders as a table right there.

If you'd rather inspect it with an external tool: open your browser's
DevTools (F12) → Console, and while the page is open you can run
`db.export()` from `script.js`'s scope to get the raw SQLite file bytes —
see "Next steps" for turning that into a downloadable `.sqlite` file.

## Project structure

```
library-project/
├── index.html      # page structure and layout
├── style.css        # card-catalog / library visual theme
├── script.js         # sql.js setup, schema, all CRUD logic, UI rendering
├── schema.sql        # the SQL schema + example queries, as reference
└── README.md          # this file
```

## How the pieces fit together

- **HTML** (`index.html`) defines the tabs (Dashboard, Books, Members,
  Issue/Return, SQL Console) and the forms/tables inside each.
- **CSS** (`style.css`) gives it a warm library / card-catalog look:
  forest green header, brass accent, dashed ledger lines, monospace for
  data-like fields (call numbers, IDs).
- **JavaScript** (`script.js`) loads sql.js, creates the SQLite database
  in memory, runs the schema from `schema.sql`, and wires up every button
  and form to real SQL statements (parameterized to avoid SQL injection).
- **SQL** (`schema.sql`) is the single source of truth for the three
  tables — `books`, `members`, `loans` — and their relationships.

## Next steps / ideas to extend it

- **Persist the database:** export it with `db.export()` and save the
  bytes to `localStorage`, IndexedDB, or a downloaded `.sqlite` file, then
  reload it on startup.
- **Add a real backend:** swap sql.js for a Node.js + Express server with
  a real SQLite/PostgreSQL file on disk, and call it via `fetch()`.
- **Fines:** add a `fine_amount` column and calculate it from days overdue.
- **Authentication:** add a simple login for librarians vs. members.
- **Barcode/ISBN lookup:** call a public books API to auto-fill title/author.

This is intentionally a **small, self-contained project** — a good
portfolio piece or learning exercise for practicing SQL schema design,
CRUD operations, and vanilla front-end development, all in one file set.
