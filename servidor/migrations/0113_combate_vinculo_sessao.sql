ALTER TABLE combat_encounters
  ADD COLUMN session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS combat_encounters_session_idx
  ON combat_encounters (session_id);
