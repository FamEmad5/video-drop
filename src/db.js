import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS videos (
  id            TEXT PRIMARY KEY,
  original_name TEXT NOT NULL,
  mime_type     TEXT NOT NULL,
  size_bytes    INTEGER NOT NULL,
  sha256        TEXT NOT NULL,
  storage_key   TEXT NOT NULL,
  created_at    TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS links (
  id             TEXT PRIMARY KEY,
  video_id       TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  token          TEXT NOT NULL UNIQUE,
  label          TEXT NOT NULL DEFAULT '',
  password_hash  TEXT,
  password_salt  TEXT,
  expires_at     TEXT,
  max_downloads  INTEGER,
  download_count INTEGER NOT NULL DEFAULT 0,
  created_at     TEXT NOT NULL,
  revoked_at     TEXT,
  last_download_at TEXT
);

CREATE INDEX IF NOT EXISTS links_video_id ON links(video_id);
`;

export function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  return db;
}
