CREATE TABLE `civil_records` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`character_id` text NOT NULL,
	`nome_civil` text NOT NULL,
	`nome_social` text,
	`data_nascimento` text,
	`sexo` text,
	`genero` text,
	`estado_civil` text,
	`nacionalidade` text,
	`dados_restritos` text DEFAULT '{}' NOT NULL,
	`situacao` text DEFAULT 'ativo' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `civil_character_unico_idx` ON `civil_records` (`campaign_id`,`character_id`);--> statement-breakpoint
CREATE INDEX `civil_campaign_idx` ON `civil_records` (`campaign_id`);--> statement-breakpoint
CREATE TABLE `civil_registry_events` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`organ_id` text,
	`ator_id` text,
	`character_id` text,
	`acao` text NOT NULL,
	`entidade` text NOT NULL,
	`entidade_id` text NOT NULL,
	`antes` text,
	`depois` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organ_id`) REFERENCES `public_organs`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`ator_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `civil_events_campaign_idx` ON `civil_registry_events` (`campaign_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `civil_events_organ_idx` ON `civil_registry_events` (`organ_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `org_members` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`organ_id` text NOT NULL,
	`character_id` text NOT NULL,
	`membership_id` text,
	`cargo` text NOT NULL,
	`inicio` integer NOT NULL,
	`fim` integer,
	`status` text DEFAULT 'ativo' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organ_id`) REFERENCES `public_organs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`membership_id`) REFERENCES `memberships`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `org_member_cargo_ativo_idx` ON `org_members` (`organ_id`,`cargo`) WHERE status = 'ativo' AND cargo NOT IN ('vice','substituto');--> statement-breakpoint
CREATE UNIQUE INDEX `org_member_pessoa_ativa_idx` ON `org_members` (`organ_id`,`character_id`) WHERE status = 'ativo';--> statement-breakpoint
CREATE INDEX `org_members_organ_idx` ON `org_members` (`organ_id`,`status`);--> statement-breakpoint
CREATE INDEX `org_members_character_idx` ON `org_members` (`character_id`);--> statement-breakpoint
CREATE TABLE `public_organs` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`territory_id` text,
	`tipo` text NOT NULL,
	`nome` text NOT NULL,
	`sigla` text,
	`data` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'ativo' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`territory_id`) REFERENCES `territories`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `organs_campaign_idx` ON `public_organs` (`campaign_id`);--> statement-breakpoint
CREATE INDEX `organs_territory_idx` ON `public_organs` (`territory_id`);--> statement-breakpoint
CREATE INDEX `organs_tipo_idx` ON `public_organs` (`campaign_id`,`tipo`);--> statement-breakpoint
CREATE TABLE `territories` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`parent_id` text,
	`nome` text NOT NULL,
	`slug` text NOT NULL,
	`tipo` text,
	`data` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`parent_id`) REFERENCES `territories`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `territories_campaign_slug_idx` ON `territories` (`campaign_id`,`slug`);--> statement-breakpoint
CREATE INDEX `territories_campaign_idx` ON `territories` (`campaign_id`);--> statement-breakpoint
CREATE INDEX `territories_parent_idx` ON `territories` (`parent_id`);