'use strict';
/**
 * Dua file database terpisah:
 *  - identity.db : pemilih, kandidat, pengaturan pemilihan, admin, log, sesi
 *  - ballots.db  : HANYA suara (tanpa ID pemilih, tanpa waktu). Tidak dapat diubah/dihapus (trigger).
 * Keduanya dibuka dalam satu koneksi (ATTACH) agar tanda "sudah memilih" dan penyimpanan suara
 * terjadi dalam SATU transaksi atomik, tetapi tidak ada kolom yang menghubungkan keduanya.
 */
const path = require('path');
const Database = require('better-sqlite3');
const cfg = require('./config');

const identityFile = path.join(cfg.DATA_DIR, 'identity.db');
const ballotsFile = path.join(cfg.DATA_DIR, 'ballots.db');

const db = new Database(identityFile);
db.pragma('journal_mode = DELETE'); // transaksi lintas-file atomik hanya terjamin pada mode ini
db.pragma('synchronous = FULL');
db.pragma('foreign_keys = ON');
db.pragma('busy_timeout = 5000');

// ballots.db dibuat/diinisialisasi sendiri lalu di-ATTACH.
{
  const b = new Database(ballotsFile);
  b.pragma('journal_mode = DELETE');
  b.exec(`
    CREATE TABLE IF NOT EXISTS votes (
      token        TEXT PRIMARY KEY,
      candidate_id INTEGER NOT NULL,
      mac          TEXT NOT NULL
    ) WITHOUT ROWID;
    CREATE TRIGGER IF NOT EXISTS votes_no_update BEFORE UPDATE ON votes
      BEGIN SELECT RAISE(ABORT, 'Suara tidak dapat diubah'); END;
    CREATE TRIGGER IF NOT EXISTS votes_no_delete BEFORE DELETE ON votes
      BEGIN SELECT RAISE(ABORT, 'Suara tidak dapat dihapus'); END;
  `);
  b.close();
}
db.exec(`ATTACH DATABASE '${ballotsFile.replace(/'/g, "''")}' AS ballots`);

db.exec(`
CREATE TABLE IF NOT EXISTS voters (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  nis             TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  class           TEXT NOT NULL,
  code_hash       TEXT NOT NULL,
  active          INTEGER NOT NULL DEFAULT 1,
  has_voted       INTEGER NOT NULL DEFAULT 0,
  voted_at        INTEGER,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until    INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_voters_class ON voters(class);

CREATE TABLE IF NOT EXISTS candidates (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  number      INTEGER NOT NULL UNIQUE,
  ketua_name  TEXT NOT NULL,
  ketua_class TEXT NOT NULL DEFAULT '',
  ketua_bio   TEXT NOT NULL DEFAULT '',
  wakil_name  TEXT NOT NULL,
  wakil_class TEXT NOT NULL DEFAULT '',
  wakil_bio   TEXT NOT NULL DEFAULT '',
  vision      TEXT NOT NULL DEFAULT '',
  mission     TEXT NOT NULL DEFAULT '',
  programs    TEXT NOT NULL DEFAULT '',
  extra_info  TEXT NOT NULL DEFAULT '',
  photo       TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS election (
  id                INTEGER PRIMARY KEY CHECK (id = 1),
  name              TEXT NOT NULL DEFAULT 'Pemilihan Ketua dan Wakil Ketua IPM',
  period            TEXT NOT NULL DEFAULT '2026/2027',
  school_name       TEXT NOT NULL DEFAULT 'Nama Sekolah',
  ipm_name          TEXT NOT NULL DEFAULT 'Pimpinan Ranting IPM',
  description       TEXT NOT NULL DEFAULT 'Gunakan hak pilihmu untuk menentukan Ketua dan Wakil Ketua IPM periode berikutnya. Pemilihan bersifat langsung, umum, bebas, dan rahasia.',
  start_at          INTEGER,
  end_at            INTEGER,
  manual_state      TEXT NOT NULL DEFAULT 'auto' CHECK (manual_state IN ('auto','open','closed')),
  results_published INTEGER NOT NULL DEFAULT 0,
  opened_at         INTEGER,
  public_url        TEXT NOT NULL DEFAULT '',
  logo_ipm          TEXT NOT NULL DEFAULT '',
  logo_school       TEXT NOT NULL DEFAULT '',
  updated_at        INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO election (id, updated_at) VALUES (1, 0);

CREATE TABLE IF NOT EXISTS admins (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  username        TEXT NOT NULL UNIQUE,
  name            TEXT NOT NULL,
  role            TEXT NOT NULL CHECK (role IN ('superadmin','panitia')),
  pass_hash       TEXT NOT NULL,
  active          INTEGER NOT NULL DEFAULT 1,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until    INTEGER NOT NULL DEFAULT 0,
  must_change     INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  last_login      INTEGER
);

CREATE TABLE IF NOT EXISTS activity_logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  ts         INTEGER NOT NULL,
  actor_type TEXT NOT NULL,
  actor_id   INTEGER,
  actor_name TEXT,
  action     TEXT NOT NULL,
  detail     TEXT,
  ip         TEXT
);
CREATE TRIGGER IF NOT EXISTS logs_no_update BEFORE UPDATE ON activity_logs
  BEGIN SELECT RAISE(ABORT, 'Log tidak dapat diubah'); END;
CREATE TRIGGER IF NOT EXISTS logs_no_delete BEFORE DELETE ON activity_logs
  BEGIN SELECT RAISE(ABORT, 'Log tidak dapat dihapus'); END;

CREATE TABLE IF NOT EXISTS sessions (
  sid     TEXT PRIMARY KEY,
  sess    TEXT NOT NULL,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_exp ON sessions(expires);
`);

module.exports = { db, identityFile, ballotsFile };
