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
