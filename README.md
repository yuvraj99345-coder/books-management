# The Reading Room — Library Management System

A self-contained library management demo built with **HTML, CSS, JavaScript, and SQLite** running entirely in your browser via [sql.js](https://sql.js.org) (SQLite compiled to WebAssembly) and persisted locally with **IndexedDB**. No backend server or build step is required.

## Implemented Features

- **Login & Registration**
  - Sign in with the seeded demo account (`admin` / `admin123`) or create a new account (`role = 'member'`).
  - Client-side validation for username (no spaces, min 2 characters), email format, password length (min 4 characters), and case-insensitive uniqueness on both username and email.
  - Clear inline error messages on invalid credentials, duplicate accounts, or startup issues.
- **Persistent Browser Storage (IndexedDB)**
  - Books, members, loans, user accounts, and custom SQL changes are automatically exported (`db.export()`) and saved to **IndexedDB** (`the-reading-room-db`) after every mutation, surviving page reloads and browser restarts.
  - Automatically falls back to `localStorage` if IndexedDB is unavailable, and displays the active storage mode in the top status indicator.
  - Includes a two-step **Reset demo data** button in the **Database** tab to restore the original sample dataset.
- **Dashboard**
  - Live counts for cataloged books, registered members, active loans, and overdue loans.
  - Recent activity ledger ordered chronologically across issue and return events.
- **Books Management**
  - Add books with validation for title, author, call number, and whole-number copies (`1–9999`).
  - Real-time search across title, author, and call number.
  - Shows total copies and currently available copies; blocks removing a book that has active loans.
- **Members Management**
  - Register library members with name validation, email format validation, and case-insensitive duplicate email protection.
  - Displays each member's active loan count; blocks removing a member with active loans.
- **Circulation (Issue / Return)**
  - Issue available books to registered members with a 14-day due date (`date('now', '+14 day')`).
  - Prevents issuing books with `0` available copies and highlights overdue loans.
  - Prevents returning an already-returned loan twice (`returned_date IS NULL` guard).
- **Database Viewer**
  - Browse every user table (`books`, `members`, `loans`, `users`, plus any tables created in the SQL Console) with row counts and formatted `NULL` values.
  - Intentionally omits the `password_hash` column from the `users` table view.
- **SQL Console**
  - Execute raw SQLite queries directly against the live database (supports `Ctrl+Enter` / `Cmd+Enter`).
  - Displays returned rows, rows modified counts, formatted `NULL` cells, and clear SQL syntax/constraint errors (foreign keys, `CHECK` constraints, `UNIQUE` constraints).
  - Automatically persists SQL changes and refreshes UI views (or warns gracefully if a schema change breaks expected tables).

## How to Run Locally

No backend, database server, or build step is needed:

1. Open `index.html` directly in any modern browser (Chrome, Edge, Firefox, Safari) by double-clicking it, or launch it using the included VS Code configuration in `.vscode/launch.json`.
   - Alternatively, you can serve the folder with any static file server on `http://localhost` (e.g., VS Code Live Server).
2. Sign in with the demo credentials:
   - **Username:** `admin`
   - **Password:** `admin123`
3. Or click **"Create an account instead"** to register a new account.

> **Network note:** An internet connection is required on first load (or when uncached) to download `sql-wasm.js` / `sql-wasm.wasm` (`sql.js` v1.10.3 from cdnjs) and Google Fonts. Once loaded, all database operations run locally in your browser.

## Project Structure

```text
library-project/
├── index.html          # Login screen, tab navigation, forms, and tables
├── style.css           # Card-catalog / library theme and feedback styles
├── script.js           # sql.js init, IndexedDB persistence, validation, CRUD, SQL console
├── schema.sql          # Reference SQL schema, constraints, indexes, and sample queries
├── .vscode/launch.json # Chrome launch configuration for index.html
└── README.md           # Project documentation
```

Note that `schema.sql` is a standalone SQL reference file with its own sample `INSERT` statements and example queries; `script.js` defines the runtime schema (with `PRAGMA foreign_keys = ON`, `CHECK` constraints, `ON DELETE RESTRICT`, and indexes) and seeds the initial demo records (`The Hobbit`, `Silent Spring`, `Sapiens`, `Asha Kapoor`, `Marcus Lee`, one active loan, and the `admin` user).

## Limitations

- **Single-browser local storage:** All data lives in your current browser's IndexedDB (or `localStorage` fallback) on one machine. Opening the app in a different browser, incognito window, or device starts with a separate database.
- **Browser quota & clearing site data:** Clearing browser site data/storage deletes the saved database and resets the app to the default seed on next load.
- **CDN dependency:** `sql.js` WebAssembly and web fonts load from external CDNs in `index.html`; if `sql-wasm.js` cannot be fetched (for example, completely offline without browser cache), the app displays a startup error.
- **UTC dates:** SQLite's `date('now')` uses UTC date strings (`YYYY-MM-DD`), so due dates and overdue checks follow UTC rather than local timezone midnight.
- **No role-based permissions:** Self-registered accounts get `role = 'member'`, but all signed-in users currently have access to all tabs (including the Database viewer and SQL Console) for demo convenience.

## Security Notes

- **Demo-only authentication:** Passwords are hashed in the browser using **unsalted SHA-256** via the Web Crypto API (`crypto.subtle.digest`) before being stored in `users.password_hash`. Unsalted SHA-256 is fast to brute-force and unsuitable for real user credentials.
- **No client-side secrecy:** Because the entire SQLite database runs in the browser and persists in IndexedDB, anyone with access to the browser session, DevTools, or the SQL Console can inspect or alter all tables (including `users`). Do **not** enter real or reused passwords.
- **Secure context requirement:** The Web Crypto API (`window.crypto.subtle`) only runs in secure contexts (`file://`, `http://localhost`, `http://127.0.0.1`, or `https://`). Serving the app over plain `http://` on a non-localhost LAN IP will disable login/registration hashing.
- **Production recommendations:** To deploy this as a real multi-user application, move SQLite/PostgreSQL and authentication to a backend API, hash passwords with a salted slow KDF (such as **Argon2id** or **bcrypt**), enforce role-based access control on endpoints, use HTTP-only session cookies or short-lived tokens, and serve exclusively over **HTTPS**.
