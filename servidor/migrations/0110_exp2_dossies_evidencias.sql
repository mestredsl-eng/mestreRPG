CREATE TABLE "faction_dossiers" (
  "id" text PRIMARY KEY NOT NULL,
  "campaign_id" text NOT NULL,
  "faction_id" text NOT NULL,
  "target_character_id" text NOT NULL,
  "knowledge_id" text NOT NULL,
  "status" text DEFAULT 'pista' NOT NULL,
  "status_before_confirmation" text,
  "confirmation_basis" text,
  "confirmed_by_membership_id" text,
  "confirmation_reason" text,
  "request_id" text,
  "payload_hash" text,
  "created_at" integer NOT NULL,
  "updated_at" integer NOT NULL,
  FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("faction_id") REFERENCES "factions"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("target_character_id") REFERENCES "characters"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("knowledge_id") REFERENCES "faction_knowledge"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("confirmed_by_membership_id") REFERENCES "memberships"("id") ON UPDATE no action ON DELETE set null,
  CONSTRAINT "faction_dossiers_status_check" CHECK (status IN ('pista','suspeito','sob_vigilancia','identificado','sobrenatural_confirmado','captura_planejada','captura_em_tentativa','capturado','perdido','abortado','escapou','resgatado','libertado','transferido')),
  CONSTRAINT "faction_dossiers_previous_status_check" CHECK (status_before_confirmation IS NULL OR status_before_confirmation IN ('pista','suspeito','sob_vigilancia','identificado')),
  CONSTRAINT "faction_dossiers_confirmation_basis_check" CHECK (confirmation_basis IS NULL OR confirmation_basis IN ('duas_fontes_independentes','evidencia_direta_inequivoca'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "faction_dossiers_target_idx" ON "faction_dossiers" ("campaign_id","faction_id","target_character_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "faction_dossiers_request_idx" ON "faction_dossiers" ("campaign_id","request_id") WHERE request_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "faction_dossiers_status_idx" ON "faction_dossiers" ("campaign_id","faction_id","status","updated_at");
--> statement-breakpoint
ALTER TABLE "faction_evidence" ADD COLUMN "origin_id" text;
--> statement-breakpoint
ALTER TABLE "faction_evidence" ADD COLUMN "classification" text DEFAULT 'indireta' NOT NULL CHECK (classification IN ('direta','indireta','testemunhal','documental','derivada'));
--> statement-breakpoint
ALTER TABLE "faction_evidence" ADD COLUMN "nature" text DEFAULT 'indireta' NOT NULL CHECK (nature IN ('direta','indireta'));
--> statement-breakpoint
ALTER TABLE "faction_evidence" ADD COLUMN "dossier_id" text REFERENCES "faction_dossiers"("id") ON UPDATE no action ON DELETE set null;
--> statement-breakpoint
ALTER TABLE "faction_evidence" ADD COLUMN "parent_evidence_id" text;
--> statement-breakpoint
ALTER TABLE "faction_evidence" ADD COLUMN "observed_at_world_ms" integer;
--> statement-breakpoint
ALTER TABLE "faction_evidence" ADD COLUMN "location_id" text;
--> statement-breakpoint
ALTER TABLE "faction_evidence" ADD COLUMN "method" text;
--> statement-breakpoint
ALTER TABLE "faction_evidence" ADD COLUMN "context" text;
--> statement-breakpoint
ALTER TABLE "faction_evidence" ADD COLUMN "integrity_status" text DEFAULT 'integra' NOT NULL CHECK (integrity_status IN ('integra','contestada','cadeia_comprometida'));
--> statement-breakpoint
ALTER TABLE "faction_evidence" ADD COLUMN "adjudicated_by_membership_id" text REFERENCES "memberships"("id") ON UPDATE no action ON DELETE set null;
--> statement-breakpoint
ALTER TABLE "faction_evidence" ADD COLUMN "adjudication_reason" text;
--> statement-breakpoint
CREATE INDEX "faction_evidence_dossier_idx" ON "faction_evidence" ("campaign_id","faction_id","dossier_id","recorded_at","id");
--> statement-breakpoint
CREATE INDEX "faction_evidence_origin_idx" ON "faction_evidence" ("campaign_id","faction_id","dossier_id","origin_id");
--> statement-breakpoint
CREATE TABLE "faction_dossier_events" (
  "id" text PRIMARY KEY NOT NULL,
  "campaign_id" text NOT NULL,
  "faction_id" text NOT NULL,
  "dossier_id" text NOT NULL,
  "evidence_id" text,
  "event_type" text NOT NULL,
  "previous_status" text,
  "next_status" text,
  "reason" text NOT NULL,
  "actor_membership_id" text,
  "request_id" text,
  "payload_hash" text,
  "created_at" integer NOT NULL,
  FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("faction_id") REFERENCES "factions"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("dossier_id") REFERENCES "faction_dossiers"("id") ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY ("evidence_id") REFERENCES "faction_evidence"("id") ON UPDATE no action ON DELETE set null,
  FOREIGN KEY ("actor_membership_id") REFERENCES "memberships"("id") ON UPDATE no action ON DELETE set null,
  CONSTRAINT "faction_dossier_events_type_check" CHECK (event_type IN ('dossie_criado','estado_alterado','confirmacao_concedida','confirmacao_retirada','evidencia_registrada','evidencia_contestada','cadeia_comprometida','cadeia_revalidada'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "faction_dossier_events_request_idx" ON "faction_dossier_events" ("campaign_id","request_id") WHERE request_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "faction_dossier_events_dossier_idx" ON "faction_dossier_events" ("campaign_id","faction_id","dossier_id","created_at","id");
--> statement-breakpoint
CREATE INDEX "faction_dossier_events_evidence_idx" ON "faction_dossier_events" ("campaign_id","evidence_id","created_at");
