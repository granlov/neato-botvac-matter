-- Underhåll: när något senast gjordes och när vi senast påminde.
CREATE TABLE maintenance (
  item TEXT PRIMARY KEY,
  done_at INTEGER NOT NULL,
  reminded_at INTEGER
);
