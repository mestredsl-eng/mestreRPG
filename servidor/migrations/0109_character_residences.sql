CREATE TABLE IF NOT EXISTS character_residences (
  id TEXT PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  character_id TEXT NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  anchor_place_id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  city TEXT,
  country TEXT,
  lat REAL NOT NULL CHECK (lat >= -90 AND lat <= 90),
  lon REAL NOT NULL CHECK (lon >= -180 AND lon <= 180),
  osm_type TEXT NOT NULL,
  osm_id TEXT NOT NULL,
  osm_class TEXT,
  osm_category TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (campaign_id, character_id)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS character_residences_campaign_anchor_idx
  ON character_residences (campaign_id, anchor_place_id);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS character_residences_character_idx
  ON character_residences (character_id);
