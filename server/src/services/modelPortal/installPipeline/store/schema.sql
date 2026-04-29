-- Install pipeline run persistence. One row per pipeline invocation; status
-- field drives the state machine. Other columns are nullable and fill in as
-- phases complete.

CREATE TABLE IF NOT EXISTS install_runs (
  id              TEXT PRIMARY KEY,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  status          TEXT NOT NULL,
  query           TEXT NOT NULL,
  quality         TEXT NOT NULL DEFAULT 'balanced',
  ctx_target      INTEGER NOT NULL DEFAULT 16384,
  candidate_repo  TEXT,
  candidates_json TEXT,
  chosen_file     TEXT,
  chosen_bytes    INTEGER,
  preset_id       TEXT,
  speed_tps       REAL,
  tune_summary    TEXT,
  failed_phase    TEXT,
  error_message   TEXT,
  error_stack     TEXT,
  bytes_total     INTEGER,
  bytes_done      INTEGER
);

CREATE INDEX IF NOT EXISTS install_runs_status_idx  ON install_runs (status);
CREATE INDEX IF NOT EXISTS install_runs_created_idx ON install_runs (created_at DESC);
