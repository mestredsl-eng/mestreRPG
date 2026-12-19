CREATE TABLE "factions" (
  "id" text PRIMARY KEY NOT NULL, "campaign_id" text NOT NULL, "name" text NOT NULL,
  "category" text, "description" text, "discovery_scope" text DEFAULT 'concedida' NOT NULL,
  "status" text DEFAULT 'ativa' NOT NULL, "company_id" text, "created_by_membership_id" text,
  "request_id" text, "payload_hash" text, "created_at" integer NOT NULL, "updated_at" integer NOT NULL,
  FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON UPDATE no action ON DELETE set null,
  FOREIGN KEY ("created_by_membership_id") REFERENCES "memberships"("id") ON UPDATE no action ON DELETE set null,
  CONSTRAINT "factions_discovery_scope_check" CHECK (discovery_scope IN ('campanha','concedida')),
  CONSTRAINT "factions_status_check" CHECK (status IN ('ativa','arquivada'))
);
--> statement-breakpoint
CREATE INDEX "factions_campaign_status_id_idx" ON "factions" ("campaign_id","status","id");
--> statement-breakpoint
CREATE INDEX "factions_company_idx" ON "factions" ("campaign_id","company_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "factions_request_idx" ON "factions" ("campaign_id","request_id") WHERE request_id IS NOT NULL;
--> statement-breakpoint
CREATE TABLE "faction_members" (
  "id" text PRIMARY KEY NOT NULL, "campaign_id" text NOT NULL, "faction_id" text NOT NULL,
  "character_id" text NOT NULL, "affiliation" text DEFAULT 'membro' NOT NULL,
  "function_key" text, "authority_key" text, "status" text DEFAULT 'ativo' NOT NULL,
  "created_by_membership_id" text, "request_id" text, "payload_hash" text,
  "created_at" integer NOT NULL, "updated_at" integer NOT NULL,
  FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("faction_id") REFERENCES "factions"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("character_id") REFERENCES "characters"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("created_by_membership_id") REFERENCES "memberships"("id") ON UPDATE no action ON DELETE set null,
  CONSTRAINT "faction_members_status_check" CHECK (status IN ('ativo','suspenso','encerrado'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "faction_members_active_idx" ON "faction_members" ("faction_id","character_id") WHERE status='ativo';
--> statement-breakpoint
CREATE UNIQUE INDEX "faction_members_request_idx" ON "faction_members" ("campaign_id","request_id") WHERE request_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "faction_members_campaign_faction_status_idx" ON "faction_members" ("campaign_id","faction_id","status","character_id");
--> statement-breakpoint
CREATE INDEX "faction_members_character_idx" ON "faction_members" ("character_id");
--> statement-breakpoint
CREATE TABLE "faction_knowledge" (
  "id" text PRIMARY KEY NOT NULL, "campaign_id" text NOT NULL, "faction_id" text NOT NULL,
  "key" text NOT NULL, "label" text NOT NULL, "content" text NOT NULL,
  "access_scope" text DEFAULT 'concedida' NOT NULL, "status" text DEFAULT 'ativo' NOT NULL,
  "created_by_membership_id" text, "request_id" text, "payload_hash" text,
  "created_at" integer NOT NULL, "updated_at" integer NOT NULL,
  FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("faction_id") REFERENCES "factions"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("created_by_membership_id") REFERENCES "memberships"("id") ON UPDATE no action ON DELETE set null,
  CONSTRAINT "faction_knowledge_scope_check" CHECK (access_scope IN ('campanha','concedida')),
  CONSTRAINT "faction_knowledge_status_check" CHECK (status IN ('ativo','arquivado'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "faction_knowledge_faction_key_idx" ON "faction_knowledge" ("campaign_id","faction_id","key");
--> statement-breakpoint
CREATE UNIQUE INDEX "faction_knowledge_request_idx" ON "faction_knowledge" ("campaign_id","request_id") WHERE request_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "faction_knowledge_faction_status_idx" ON "faction_knowledge" ("campaign_id","faction_id","status");
--> statement-breakpoint
CREATE TABLE "faction_access_grants" (
  "id" text PRIMARY KEY NOT NULL, "campaign_id" text NOT NULL, "faction_id" text NOT NULL,
  "faction_member_id" text NOT NULL, "target_type" text NOT NULL, "target_id" text NOT NULL,
  "status" text DEFAULT 'ativa' NOT NULL, "reason" text, "revoked_reason" text,
  "granted_by_membership_id" text, "revoked_by_membership_id" text,
  "granted_at" integer NOT NULL, "revoked_at" integer, "request_id" text, "payload_hash" text,
  "created_at" integer NOT NULL,
  FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("faction_id") REFERENCES "factions"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("faction_member_id") REFERENCES "faction_members"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("granted_by_membership_id") REFERENCES "memberships"("id") ON UPDATE no action ON DELETE set null,
  FOREIGN KEY ("revoked_by_membership_id") REFERENCES "memberships"("id") ON UPDATE no action ON DELETE set null,
  CONSTRAINT "faction_access_target_check" CHECK ((target_type='existencia' AND target_id='__existencia__') OR (target_type='conhecimento' AND target_id<>'__existencia__')),
  CONSTRAINT "faction_access_status_check" CHECK (status IN ('ativa','revogada'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "faction_access_grants_active_idx" ON "faction_access_grants" ("faction_member_id","target_type","target_id") WHERE status='ativa';
--> statement-breakpoint
CREATE UNIQUE INDEX "faction_access_grants_request_idx" ON "faction_access_grants" ("campaign_id","request_id") WHERE request_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "faction_access_grants_faction_idx" ON "faction_access_grants" ("campaign_id","faction_id");
--> statement-breakpoint
CREATE INDEX "faction_access_grants_member_idx" ON "faction_access_grants" ("campaign_id","faction_member_id","status");
--> statement-breakpoint
CREATE TABLE "faction_evidence" (
  "id" text PRIMARY KEY NOT NULL, "campaign_id" text NOT NULL, "faction_id" text NOT NULL,
  "knowledge_id" text NOT NULL, "source_type" text NOT NULL, "source_id" text,
  "summary" text NOT NULL, "confidence" text DEFAULT 'duvidosa' NOT NULL,
  "recorded_by_membership_id" text, "request_id" text, "payload_hash" text,
  "recorded_at" integer NOT NULL,
  FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("faction_id") REFERENCES "factions"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("knowledge_id") REFERENCES "faction_knowledge"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("recorded_by_membership_id") REFERENCES "memberships"("id") ON UPDATE no action ON DELETE set null,
  CONSTRAINT "faction_evidence_source_check" CHECK (source_type IN ('manual','npc_memoria','publicacao','audit_log','world_place','character','external_url')),
  CONSTRAINT "faction_evidence_confidence_check" CHECK (confidence IN ('certeza','provavel','duvidosa'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "faction_evidence_request_idx" ON "faction_evidence" ("campaign_id","request_id") WHERE request_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "faction_evidence_knowledge_idx" ON "faction_evidence" ("campaign_id","faction_id","knowledge_id","recorded_at","id");
