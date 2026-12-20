-- One row per signed-in Google account (only the opaque Google user id is stored, no name or e-mail).
CREATE TABLE users (
  id          TEXT PRIMARY KEY,
  created_at  INTEGER NOT NULL
);

-- Finished games, in the same record format the scorer keeps locally (localStorage 'fs-history').
-- Deleting a game leaves a tombstone (deleted = 1) so the deletion reaches the user's other devices.
CREATE TABLE games (
  user_id     TEXT    NOT NULL,
  game        TEXT    NOT NULL CHECK (game IN ('forest','moor','smoky')),
  id          TEXT    NOT NULL,
  saved_at    INTEGER NOT NULL,   -- client time of the last save (last write wins)
  updated_at  INTEGER NOT NULL,   -- server time of the last change (drives incremental sync)
  deleted     INTEGER NOT NULL DEFAULT 0,
  data        TEXT    NOT NULL,   -- the record as JSON ('{}' for a tombstone)
  PRIMARY KEY (user_id, game, id)
);
CREATE INDEX games_by_update ON games (user_id, updated_at);
