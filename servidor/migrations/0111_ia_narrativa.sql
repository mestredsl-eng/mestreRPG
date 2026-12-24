CREATE TABLE IF NOT EXISTS ia_narrative_items (
  id TEXT PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  universe TEXT,
  edition TEXT,
  status TEXT NOT NULL DEFAULT 'pendente',
  source_refs TEXT NOT NULL DEFAULT '[]',
  metadata TEXT NOT NULL DEFAULT '{}',
  version INTEGER NOT NULL DEFAULT 1,
  approved_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  approved_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ia_narrative_items_campaign_status_updated_idx
  ON ia_narrative_items (campaign_id, status, updated_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ia_narrative_items_owner_idx
  ON ia_narrative_items (owner_id, campaign_id, updated_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ia_narrative_items_session_idx
  ON ia_narrative_items (campaign_id, session_id);
