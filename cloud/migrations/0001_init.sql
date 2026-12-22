-- Kartor från städningar. Bilderna är små (tiotals kB), så de ryms i D1.
CREATE TABLE runs (
  id TEXT PRIMARY KEY,
  robot_serial TEXT,
  received_at INTEGER NOT NULL,
  started_at INTEGER,
  ended_at INTEGER,
  coverage REAL,
  width INTEGER,
  height INTEGER,
  map_png BLOB NOT NULL,
  floor_png BLOB,
  run_png BLOB,
  manifest TEXT,
  notified INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX runs_when ON runs (received_at DESC);

-- Uppladdningar vi inte förstår ännu (t.ex. gen2:s format), för felsökning.
CREATE TABLE raw_uploads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  received_at INTEGER NOT NULL,
  robot_serial TEXT,
  job_id TEXT,
  size INTEGER NOT NULL,
  files TEXT,
  body BLOB
);
