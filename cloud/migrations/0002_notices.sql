-- Senast skickade notis per nyckel (t.ex. "error:stuck"), för att inte spamma.
CREATE TABLE notices (
  key TEXT PRIMARY KEY,
  sent_at INTEGER NOT NULL
);
