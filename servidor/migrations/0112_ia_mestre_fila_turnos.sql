CREATE TABLE IF NOT EXISTS ia_mestre_session_configs (
  session_id TEXT PRIMARY KEY NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'ativa',
  universe TEXT NOT NULL,
  edition TEXT NOT NULL,
  external_consent_at INTEGER NOT NULL,
  external_consent_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ia_mestre_session_configs_campaign_status_idx
  ON ia_mestre_session_configs (campaign_id, status);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS ia_mestre_turn_jobs (
  id TEXT PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  source_message_id TEXT NOT NULL REFERENCES chat_messages(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pendente',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  available_at INTEGER NOT NULL,
  lease_owner TEXT,
  lease_expires_at INTEGER,
  result_json TEXT,
  error_code TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  completed_at INTEGER
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS ia_mestre_turn_jobs_session_source_idx
  ON ia_mestre_turn_jobs (session_id, source_message_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ia_mestre_turn_jobs_claim_idx
  ON ia_mestre_turn_jobs (status, available_at, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ia_mestre_turn_jobs_session_status_idx
  ON ia_mestre_turn_jobs (session_id, status, created_at);
--> statement-breakpoint
ALTER TABLE ia_mestre_session_configs
  ADD COLUMN reserved_context_enabled INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE ia_mestre_session_configs
  ADD COLUMN reserved_context_consent_at INTEGER;
--> statement-breakpoint
ALTER TABLE ia_mestre_session_configs
  ADD COLUMN reserved_context_consent_by TEXT REFERENCES users(id) ON DELETE SET NULL;


--> statement-breakpoint
ALTER TABLE ia_mestre_turn_jobs
  ADD COLUMN provider_call_count INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE ia_mestre_turn_jobs
  ADD COLUMN last_provider_call_at INTEGER;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ia_mestre_turn_jobs_campaign_provider_window_idx
  ON ia_mestre_turn_jobs (campaign_id, last_provider_call_at);
