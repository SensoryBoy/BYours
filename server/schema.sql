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

CREATE TABLE IF NOT EXISTS trips (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL REFERENCES users (id),
  member_ids TEXT NOT NULL,
  origin TEXT NOT NULL,
  destination TEXT NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  mode TEXT NOT NULL,
  note TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS gallery_assets (
  id TEXT PRIMARY KEY,
  trip_id TEXT REFERENCES trips (id) ON DELETE CASCADE,
  entry_id TEXT REFERENCES entries (id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  media_url TEXT,
  content TEXT,
  CHECK ((trip_id IS NULL) <> (entry_id IS NULL)),
  CHECK ((media_url IS NULL) <> (content IS NULL))
);

CREATE INDEX IF NOT EXISTS assets_by_trip ON gallery_assets (trip_id);
CREATE INDEX IF NOT EXISTS assets_by_entry ON gallery_assets (entry_id);
CREATE INDEX IF NOT EXISTS assets_by_url ON gallery_assets (media_url) WHERE media_url IS NOT NULL;

CREATE TRIGGER IF NOT EXISTS protect_gallery_visibility
BEFORE UPDATE OF scope, body ON entries
WHEN (NEW.scope <> OLD.scope OR NEW.body GLOB 'BYOURS:1:*')
  AND EXISTS (SELECT 1 FROM gallery_assets WHERE entry_id = OLD.id)
BEGIN
  SELECT RAISE(ABORT, 'Remove extra attachments before changing visibility');
END;

CREATE TABLE IF NOT EXISTS entry_comments (
  id TEXT PRIMARY KEY,
  entry_id TEXT NOT NULL REFERENCES entries (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  mime TEXT,
  content TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS comments_by_entry ON entry_comments (entry_id, created_at);

CREATE TABLE IF NOT EXISTS entry_reactions (
  entry_id TEXT NOT NULL REFERENCES entries (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  emoji TEXT NOT NULL,
  PRIMARY KEY (entry_id, user_id)
);

CREATE TABLE IF NOT EXISTS promise_days (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL REFERENCES users (id),
  title TEXT NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL,
  photo TEXT
);

CREATE TABLE IF NOT EXISTS promise_wishes (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL REFERENCES users (id),
  title TEXT NOT NULL,
  date TEXT NOT NULL,
  entry_id TEXT REFERENCES entries (id) ON DELETE SET NULL,
  trip_id TEXT REFERENCES trips (id) ON DELETE SET NULL,
  done INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  photo TEXT
);

CREATE TABLE IF NOT EXISTS promise_letters (
  id TEXT PRIMARY KEY,
  author_id TEXT NOT NULL REFERENCES users (id),
  recipient_id TEXT NOT NULL REFERENCES users (id),
  title TEXT NOT NULL,
  date TEXT NOT NULL,
  text TEXT NOT NULL,
  joint INTEGER NOT NULL,
  partner_text TEXT,
  photo TEXT
);

CREATE TABLE IF NOT EXISTS letter_audio (
  letter_id TEXT PRIMARY KEY REFERENCES promise_letters (id) ON DELETE CASCADE,
  mime TEXT NOT NULL,
  content TEXT NOT NULL
);
