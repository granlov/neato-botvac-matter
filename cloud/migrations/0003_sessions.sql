-- Städningar enligt ESP32:n (lämnade och återvände till laddstationen),
-- även utan karta. ended_at är avrundad till minut, så en omsändning inte
-- skapar dubbletter.
CREATE TABLE sessions (
  ended_at INTEGER PRIMARY KEY,
  minutes INTEGER NOT NULL,
  started_from_home INTEGER NOT NULL DEFAULT 0
);
