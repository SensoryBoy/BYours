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
