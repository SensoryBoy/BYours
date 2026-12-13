CREATE TABLE IF NOT EXISTS invites (
  code_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  salt TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  owner INTEGER NOT NULL CHECK (owner IN (0, 1)),
  invitation TEXT UNIQUE REFERENCES invites (code_hash)
);

CREATE UNIQUE INDEX IF NOT EXISTS one_owner ON users (owner) WHERE owner = 1;

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS entries (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL REFERENCES users (id),
  date TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  mood TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('private', 'shared')),
  photo TEXT,
  sticker TEXT
);

CREATE INDEX IF NOT EXISTS entry_author ON entries (author_id);
CREATE INDEX IF NOT EXISTS entry_scope_date ON entries (scope, date);

CREATE TABLE IF NOT EXISTS entry_readers (
  entry_id TEXT NOT NULL REFERENCES entries (id) ON DELETE CASCADE,
  reader_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  PRIMARY KEY (entry_id, reader_id)
);

CREATE TABLE IF NOT EXISTS links (
  id TEXT PRIMARY KEY,
  first_id TEXT NOT NULL REFERENCES entries (id) ON DELETE CASCADE,
  second_id TEXT NOT NULL REFERENCES entries (id) ON DELETE CASCADE,
  CHECK (first_id < second_id),
  UNIQUE (first_id, second_id)
);

CREATE INDEX IF NOT EXISTS link_second ON links (second_id);

CREATE TRIGGER IF NOT EXISTS unlink_after_entry_change
AFTER UPDATE OF date, scope ON entries
WHEN NEW.date <> OLD.date OR NEW.scope <> OLD.scope
BEGIN
  DELETE FROM links WHERE first_id = NEW.id OR second_id = NEW.id;
END;

CREATE TABLE IF NOT EXISTS stickers (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  url TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS sticker_user ON stickers (user_id);

CREATE TABLE IF NOT EXISTS appearances (
  user_id TEXT PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  background TEXT,
  opacity INTEGER NOT NULL CHECK (opacity BETWEEN 0 AND 100),
  fit TEXT NOT NULL CHECK (fit IN ('contain', 'cover'))
);
