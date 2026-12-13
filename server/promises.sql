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
