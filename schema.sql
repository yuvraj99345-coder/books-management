-- ============================================================
-- THE READING ROOM — LIBRARY MANAGEMENT SYSTEM
-- Complete SQLite Database Schema
-- ============================================================

PRAGMA foreign_keys = ON;

-- ============================================================
-- 1. BOOKS
-- ============================================================

CREATE TABLE IF NOT EXISTS books (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    title       TEXT NOT NULL,
    author      TEXT NOT NULL,
    call_number TEXT NOT NULL,
    copies      INTEGER NOT NULL DEFAULT 1 CHECK (copies >= 0)
);

-- ============================================================
-- 2. MEMBERS
-- ============================================================

CREATE TABLE IF NOT EXISTS members (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    name    TEXT NOT NULL,
    email   TEXT NOT NULL UNIQUE
);

-- ============================================================
-- 3. LOANS
-- ============================================================

CREATE TABLE IF NOT EXISTS loans (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    book_id       INTEGER NOT NULL,
    member_id     INTEGER NOT NULL,
    issued_date   TEXT NOT NULL,
    due_date      TEXT NOT NULL,
    returned_date TEXT,

    FOREIGN KEY (book_id)
        REFERENCES books(id)
        ON DELETE RESTRICT
        ON UPDATE CASCADE,

    FOREIGN KEY (member_id)
        REFERENCES members(id)
        ON DELETE RESTRICT
        ON UPDATE CASCADE
);

-- ============================================================
-- 4. USERS / LOGIN ACCOUNTS
-- ============================================================

CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    username      TEXT NOT NULL UNIQUE,
    email         TEXT UNIQUE,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'member',
    created_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CHECK (length(trim(username)) > 0),
    CHECK (length(password_hash) > 0),
    CHECK (role IN ('admin', 'librarian', 'member'))
);

-- ============================================================
-- 5. INDEXES
-- ============================================================

CREATE INDEX IF NOT EXISTS idx_books_title
ON books(title);

CREATE INDEX IF NOT EXISTS idx_books_author
ON books(author);

CREATE INDEX IF NOT EXISTS idx_members_email
ON members(email);

CREATE INDEX IF NOT EXISTS idx_loans_book
ON loans(book_id);

CREATE INDEX IF NOT EXISTS idx_loans_member
ON loans(member_id);

CREATE INDEX IF NOT EXISTS idx_loans_due_date
ON loans(due_date);

CREATE INDEX IF NOT EXISTS idx_users_username
ON users(username);

CREATE INDEX IF NOT EXISTS idx_users_email
ON users(email);

-- ============================================================
-- 6. SAMPLE BOOKS
-- ============================================================

INSERT INTO books (title, author, call_number, copies)
VALUES
('The Great Gatsby', 'F. Scott Fitzgerald', 'FIC-FIT', 3),
('1984', 'George Orwell', 'FIC-ORW', 4),
('To Kill a Mockingbird', 'Harper Lee', 'FIC-LEE', 2),
('Pride and Prejudice', 'Jane Austen', 'FIC-AUS', 3),
('The Hobbit', 'J.R.R. Tolkien', 'FIC-TOL', 4);

-- ============================================================
-- 7. SAMPLE MEMBERS
-- ============================================================

INSERT INTO members (name, email)
VALUES
('John Smith', 'john@example.com'),
('Sarah Johnson', 'sarah@example.com');

-- ============================================================
-- 8. CHECK TABLES
-- ============================================================

SELECT name
FROM sqlite_master
WHERE type = 'table'
ORDER BY name;

-- ============================================================
-- 9. VIEW ALL USERS
-- ============================================================

SELECT
    id,
    username,
    email,
    role,
    created_at
FROM users
ORDER BY id;

-- ============================================================
-- 10. VIEW ALL BOOKS
-- ============================================================

SELECT *
FROM books
ORDER BY id;

-- ============================================================
-- 11. VIEW ALL MEMBERS
-- ============================================================

SELECT *
FROM members
ORDER BY id;

-- ============================================================
-- 12. CURRENT LOANS
-- ============================================================

SELECT
    l.id,
    b.title AS book,
    m.name AS member,
    l.issued_date,
    l.due_date,
    l.returned_date
FROM loans l
JOIN books b
    ON b.id = l.book_id
JOIN members m
    ON m.id = l.member_id
WHERE l.returned_date IS NULL
ORDER BY l.due_date;

-- ============================================================
-- 13. OVERDUE BOOKS
-- ============================================================

SELECT
    l.id,
    b.title AS book,
    m.name AS member,
    l.due_date
FROM loans l
JOIN books b
    ON b.id = l.book_id
JOIN members m
    ON m.id = l.member_id
WHERE l.returned_date IS NULL
  AND l.due_date < date('now')
ORDER BY l.due_date;

-- ============================================================
-- 14. MOST ACTIVE BORROWERS
-- ============================================================

SELECT
    m.id,
    m.name,
    m.email,
    COUNT(l.id) AS total_loans
FROM members m
LEFT JOIN loans l
    ON l.member_id = m.id
GROUP BY m.id, m.name, m.email
ORDER BY total_loans DESC;

-- ============================================================
-- END
-- ============================================================