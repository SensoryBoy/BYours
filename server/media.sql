CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users (id),
  storage TEXT NOT NULL CHECK (storage IN ('private', 'drive')),
  drive_id TEXT UNIQUE,
  mime TEXT NOT NULL,
  has_thumbnail INTEGER NOT NULL DEFAULT 0,
  thumbnail BLOB,
  deleting INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS drive_auth (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  refresh_token TEXT NOT NULL
);
