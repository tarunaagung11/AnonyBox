const { DatabaseSync } = require('node:sqlite');
const { DB_PATH, ADMIN_USERNAME, ADMIN_PASSWORD } = require('./config');
const { hashPassword } = require('./auth');

const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS admin_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    is_open INTEGER NOT NULL DEFAULT 1,
    auto_publish INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Tabel publik: HANYA menyimpan data yang aman tampil di layar proyektor.
  -- Tidak pernah menyimpan nama atau divisi pelapor.
  CREATE TABLE IF NOT EXISTS complaints (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    category TEXT NOT NULL DEFAULT 'Umum',
    content TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'published' CHECK(status IN ('published', 'pending', 'hidden')),
    is_highlighted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (session_id) REFERENCES sessions(id) ON DELETE CASCADE
  );

  -- Tabel internal: HANYA diakses oleh endpoint /api/admin/* yang terautentikasi.
  CREATE TABLE IF NOT EXISTS complaint_identities (
    complaint_id INTEGER PRIMARY KEY,
    reporter_name TEXT NOT NULL,
    department TEXT NOT NULL DEFAULT '',
    followup_status TEXT NOT NULL DEFAULT 'baru' CHECK(followup_status IN ('baru', 'diproses', 'selesai')),
    internal_notes TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY (complaint_id) REFERENCES complaints(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_complaints_session_status
    ON complaints(session_id, status, created_at DESC);
`);

// Seed akun admin awal jika belum ada
const existingAdmin = db.prepare('SELECT id FROM admin_users LIMIT 1').get();
if (!existingAdmin) {
  db.prepare('INSERT INTO admin_users (username, password_hash) VALUES (?, ?)').run(
    ADMIN_USERNAME,
    hashPassword(ADMIN_PASSWORD)
  );
}

// Seed sesi default agar langsung siap dicoba
const existingSession = db.prepare('SELECT id FROM sessions LIMIT 1').get();
if (!existingSession) {
  db.prepare(
    `INSERT INTO sessions (slug, title, description, is_open, auto_publish)
     VALUES (?, ?, ?, 1, 1)`
  ).run('general-meeting', 'General Meeting', '');
}

function getSessionBySlug(slug) {
  return db
    .prepare(
      `SELECT id, slug, title, description, is_open, auto_publish, created_at
       FROM sessions WHERE slug = ?`
    )
    .get(slug);
}

function getSessionById(id) {
  return db
    .prepare(
      `SELECT id, slug, title, description, is_open, auto_publish, created_at
       FROM sessions WHERE id = ?`
    )
    .get(id);
}

function listSessionsWithCounts() {
  return db
    .prepare(
      `SELECT
         s.id, s.slug, s.title, s.description, s.is_open, s.auto_publish, s.created_at,
         COUNT(c.id) AS total_complaints,
         SUM(CASE WHEN c.status = 'published' THEN 1 ELSE 0 END) AS published_count,
         SUM(CASE WHEN c.status = 'pending' THEN 1 ELSE 0 END) AS pending_count,
         SUM(CASE WHEN c.status = 'hidden' THEN 1 ELSE 0 END) AS hidden_count
       FROM sessions s
       LEFT JOIN complaints c ON c.session_id = s.id
       GROUP BY s.id
       ORDER BY s.id DESC`
    )
    .all();
}

// Query PUBLIK: hanya kolom aman dari tabel complaints (tanpa join identitas)
function listPublicComplaints(sessionId) {
  return db
    .prepare(
      `SELECT id, session_id, category, content, status, is_highlighted, created_at
       FROM complaints
       WHERE session_id = ? AND status = 'published'
       ORDER BY id DESC`
    )
    .all(sessionId);
}

function getPublicComplaintById(complaintId) {
  return db
    .prepare(
      `SELECT id, session_id, category, content, status, is_highlighted, created_at
       FROM complaints
       WHERE id = ?`
    )
    .get(complaintId);
}

// Query INTERNAL ADMIN: menggabungkan keluhan + identitas pelapor & tindak lanjut
function listAdminComplaints(sessionId) {
  return db
    .prepare(
      `SELECT
         c.id, c.session_id, c.category, c.content, c.status, c.is_highlighted, c.created_at,
         ci.reporter_name, ci.department, ci.followup_status, ci.internal_notes, ci.updated_at
       FROM complaints c
       INNER JOIN complaint_identities ci ON ci.complaint_id = c.id
       WHERE c.session_id = ?
       ORDER BY c.id DESC`
    )
    .all(sessionId);
}

function getAdminComplaintById(complaintId) {
  return db
    .prepare(
      `SELECT
         c.id, c.session_id, c.category, c.content, c.status, c.is_highlighted, c.created_at,
         ci.reporter_name, ci.department, ci.followup_status, ci.internal_notes, ci.updated_at
       FROM complaints c
       INNER JOIN complaint_identities ci ON ci.complaint_id = c.id
       WHERE c.id = ?`
    )
    .get(complaintId);
}

// Transaksi atomik untuk menyimpan keluhan publik & identitas internal secara terpisah
function createComplaint({ sessionId, category, content, status, reporterName, department }) {
  db.exec('BEGIN');
  try {
    const info = db
      .prepare(
        `INSERT INTO complaints (session_id, category, content, status)
         VALUES (?, ?, ?, ?)`
      )
      .run(sessionId, category, content, status);

    const complaintId = Number(info.lastInsertRowid);

    db.prepare(
      `INSERT INTO complaint_identities (complaint_id, reporter_name, department)
       VALUES (?, ?, ?)`
    ).run(complaintId, reporterName, department);

    db.exec('COMMIT');

    return {
      publicRecord: getPublicComplaintById(complaintId),
      adminRecord: getAdminComplaintById(complaintId),
    };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function setComplaintHighlight(sessionId, complaintId, highlighted) {
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE complaints SET is_highlighted = 0 WHERE session_id = ?').run(sessionId);
    if (highlighted) {
      db.prepare(
        `UPDATE complaints
         SET is_highlighted = 1, status = 'published'
         WHERE id = ? AND session_id = ?`
      ).run(complaintId, sessionId);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

module.exports = {
  db,
  getSessionBySlug,
  getSessionById,
  listSessionsWithCounts,
  listPublicComplaints,
  getPublicComplaintById,
  listAdminComplaints,
  getAdminComplaintById,
  createComplaint,
  setComplaintHighlight,
};
