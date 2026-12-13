CREATE TABLE IF NOT EXISTS entry_readers (
  entry_id TEXT NOT NULL REFERENCES entries (id) ON DELETE CASCADE,
  reader_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  PRIMARY KEY (entry_id, reader_id)
);
