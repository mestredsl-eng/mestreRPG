CREATE TABLE "experimental_installations" (
 "id" text PRIMARY KEY NOT NULL,"campaign_id" text NOT NULL,"faction_id" text NOT NULL,"property_id" text NOT NULL,
 "company_id" text,"codename" text NOT NULL,"purpose" text NOT NULL,"category" text,
 "status" text DEFAULT 'configurada' NOT NULL,"secrecy" text DEFAULT 'restrita' NOT NULL,"notes" text,
 "request_id" text,"payload_hash" text,"created_by_membership_id" text,"created_at" integer NOT NULL,"updated_at" integer NOT NULL,
 FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON UPDATE no action ON DELETE cascade,
 FOREIGN KEY ("faction_id") REFERENCES "factions"("id") ON UPDATE no action ON DELETE cascade,
 FOREIGN KEY ("property_id") REFERENCES "properties"("id") ON UPDATE no action ON DELETE restrict,
 FOREIGN KEY ("company_id") REFERENCES "companies"("id") ON UPDATE no action ON DELETE set null,
 FOREIGN KEY ("created_by_membership_id") REFERENCES "memberships"("id") ON UPDATE no action ON DELETE set null,
 CONSTRAINT "experimental_installations_status_check" CHECK (status IN ('configurada','ativa','suspensa','encerrada')),
 CONSTRAINT "experimental_installations_secrecy_check" CHECK (secrecy IN ('restrita','sigilosa','compartimentada'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "experimental_installations_request_idx" ON "experimental_installations" ("campaign_id","request_id") WHERE request_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "experimental_installations_campaign_status_idx" ON "experimental_installations" ("campaign_id","status","id");
--> statement-breakpoint
CREATE INDEX "experimental_installations_faction_idx" ON "experimental_installations" ("campaign_id","faction_id");
--> statement-breakpoint
CREATE INDEX "experimental_installations_property_idx" ON "experimental_installations" ("campaign_id","property_id");
--> statement-breakpoint
CREATE TABLE "experimental_installation_staff" (
 "id" text PRIMARY KEY NOT NULL,"campaign_id" text NOT NULL,"installation_id" text NOT NULL,"character_id" text NOT NULL,
 "employment_id" text,"faction_member_id" text,"function_key" text,"status" text DEFAULT 'ativo' NOT NULL,
 "request_id" text,"payload_hash" text,"added_by_membership_id" text,"created_at" integer NOT NULL,"updated_at" integer NOT NULL,
 FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON UPDATE no action ON DELETE cascade,
 FOREIGN KEY ("installation_id") REFERENCES "experimental_installations"("id") ON UPDATE no action ON DELETE cascade,
 FOREIGN KEY ("character_id") REFERENCES "characters"("id") ON UPDATE no action ON DELETE cascade,
 FOREIGN KEY ("employment_id") REFERENCES "employments"("id") ON UPDATE no action ON DELETE set null,
 FOREIGN KEY ("faction_member_id") REFERENCES "faction_members"("id") ON UPDATE no action ON DELETE set null,
 FOREIGN KEY ("added_by_membership_id") REFERENCES "memberships"("id") ON UPDATE no action ON DELETE set null,
 CONSTRAINT "experimental_installation_staff_status_check" CHECK (status IN ('ativo','suspenso','encerrado'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "experimental_installation_staff_active_idx" ON "experimental_installation_staff" ("installation_id","character_id") WHERE status='ativo';
--> statement-breakpoint
CREATE UNIQUE INDEX "experimental_installation_staff_request_idx" ON "experimental_installation_staff" ("campaign_id","request_id") WHERE request_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "experimental_installation_staff_installation_idx" ON "experimental_installation_staff" ("campaign_id","installation_id","status");
--> statement-breakpoint
CREATE INDEX "experimental_installation_staff_character_idx" ON "experimental_installation_staff" ("campaign_id","character_id");
--> statement-breakpoint
CREATE TABLE "experimental_installation_access" (
 "id" text PRIMARY KEY NOT NULL,"campaign_id" text NOT NULL,"installation_id" text NOT NULL,"staff_id" text NOT NULL,
 "scope" text NOT NULL,"target_id" text DEFAULT '__all__' NOT NULL,"status" text DEFAULT 'ativa' NOT NULL,
 "reason" text,"granted_by_membership_id" text,"revoked_by_membership_id" text,
 "granted_at" integer NOT NULL,"revoked_at" integer,"created_at" integer NOT NULL,
 FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON UPDATE no action ON DELETE cascade,
 FOREIGN KEY ("installation_id") REFERENCES "experimental_installations"("id") ON UPDATE no action ON DELETE cascade,
 FOREIGN KEY ("staff_id") REFERENCES "experimental_installation_staff"("id") ON UPDATE no action ON DELETE cascade,
 FOREIGN KEY ("granted_by_membership_id") REFERENCES "memberships"("id") ON UPDATE no action ON DELETE set null,
 FOREIGN KEY ("revoked_by_membership_id") REFERENCES "memberships"("id") ON UPDATE no action ON DELETE set null,
 CONSTRAINT "experimental_installation_access_scope_check" CHECK (scope IN ('existencia','localizacao','tarefa','equipe','recursos','finalidade','sujeitos')),
 CONSTRAINT "experimental_installation_access_status_check" CHECK (status IN ('ativa','revogada')),
  CONSTRAINT "experimental_installation_access_target_check" CHECK ((scope = 'existencia' AND target_id = '__existencia__') OR (scope = 'tarefa') OR (scope IN ('localizacao','equipe','recursos','finalidade','sujeitos') AND target_id = '__all__'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "experimental_installation_access_active_idx" ON "experimental_installation_access" ("staff_id","scope","target_id") WHERE status='ativa';
--> statement-breakpoint
CREATE INDEX "experimental_installation_access_installation_idx" ON "experimental_installation_access" ("campaign_id","installation_id","status");
--> statement-breakpoint
CREATE INDEX "experimental_installation_access_staff_idx" ON "experimental_installation_access" ("campaign_id","staff_id","status");
--> statement-breakpoint
CREATE TABLE "experimental_installation_tasks" (
 "id" text PRIMARY KEY NOT NULL,"campaign_id" text NOT NULL,"installation_id" text NOT NULL,"assigned_staff_id" text,
 "title" text NOT NULL,"instructions" text NOT NULL,"status" text DEFAULT 'pendente' NOT NULL,"priority" integer DEFAULT 0 NOT NULL,
 "request_id" text,"payload_hash" text,"created_by_membership_id" text,"created_at" integer NOT NULL,"updated_at" integer NOT NULL,
 FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON UPDATE no action ON DELETE cascade,
 FOREIGN KEY ("installation_id") REFERENCES "experimental_installations"("id") ON UPDATE no action ON DELETE cascade,
 FOREIGN KEY ("assigned_staff_id") REFERENCES "experimental_installation_staff"("id") ON UPDATE no action ON DELETE set null,
 FOREIGN KEY ("created_by_membership_id") REFERENCES "memberships"("id") ON UPDATE no action ON DELETE set null,
 CONSTRAINT "experimental_installation_tasks_status_check" CHECK (status IN ('pendente','em_andamento','concluida','cancelada','bloqueada'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "experimental_installation_tasks_request_idx" ON "experimental_installation_tasks" ("campaign_id","request_id") WHERE request_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "experimental_installation_tasks_installation_idx" ON "experimental_installation_tasks" ("campaign_id","installation_id","status","id");
--> statement-breakpoint
CREATE INDEX "experimental_installation_tasks_staff_idx" ON "experimental_installation_tasks" ("assigned_staff_id","status");
--> statement-breakpoint
CREATE TABLE "experimental_installation_assets" (
 "id" text PRIMARY KEY NOT NULL,"campaign_id" text NOT NULL,"installation_id" text NOT NULL,
 "resource_type" text NOT NULL,"resource_id" text NOT NULL,"status" text DEFAULT 'vinculado' NOT NULL,
 "notes" text,"linked_by_membership_id" text,"created_at" integer NOT NULL,
 FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON UPDATE no action ON DELETE cascade,
 FOREIGN KEY ("installation_id") REFERENCES "experimental_installations"("id") ON UPDATE no action ON DELETE cascade,
 FOREIGN KEY ("linked_by_membership_id") REFERENCES "memberships"("id") ON UPDATE no action ON DELETE set null,
 CONSTRAINT "experimental_installation_assets_type_check" CHECK (resource_type IN ('vehicle','inventory','equipment','money_transaction')),
 CONSTRAINT "experimental_installation_assets_status_check" CHECK (status IN ('vinculado','removido'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "experimental_installation_assets_resource_idx" ON "experimental_installation_assets" ("installation_id","resource_type","resource_id");
--> statement-breakpoint
CREATE INDEX "experimental_installation_assets_installation_idx" ON "experimental_installation_assets" ("campaign_id","installation_id","status");
--> statement-breakpoint
CREATE TABLE "experimental_installation_subjects" (
 "id" text PRIMARY KEY NOT NULL,"campaign_id" text NOT NULL,"installation_id" text NOT NULL,"character_id" text NOT NULL,
 "relation" text NOT NULL,"status" text DEFAULT 'ativo' NOT NULL,"notes" text,"recorded_by_membership_id" text,
 "created_at" integer NOT NULL,"updated_at" integer NOT NULL,
 FOREIGN KEY ("campaign_id") REFERENCES "campaigns"("id") ON UPDATE no action ON DELETE cascade,
 FOREIGN KEY ("installation_id") REFERENCES "experimental_installations"("id") ON UPDATE no action ON DELETE cascade,
 FOREIGN KEY ("character_id") REFERENCES "characters"("id") ON UPDATE no action ON DELETE cascade,
 FOREIGN KEY ("recorded_by_membership_id") REFERENCES "memberships"("id") ON UPDATE no action ON DELETE set null,
 CONSTRAINT "experimental_installation_subjects_relation_check" CHECK (relation IN ('observado','retido','em_estudo','liberado','transferido')),
 CONSTRAINT "experimental_installation_subjects_status_check" CHECK (status IN ('ativo','encerrado'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "experimental_installation_subjects_active_idx" ON "experimental_installation_subjects" ("installation_id","character_id") WHERE status='ativo';
--> statement-breakpoint
CREATE INDEX "experimental_installation_subjects_installation_idx" ON "experimental_installation_subjects" ("campaign_id","installation_id","status");
