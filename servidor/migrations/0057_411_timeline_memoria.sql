CREATE TABLE `campaign_timeline` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`fonte_tipo` text NOT NULL,
	`fonte_id` text NOT NULL,
	`entidade_tipo` text,
	`entidade_id` text,
	`personagem_id` text,
	`tempo_mundo` text,
	`ocorrido_em` integer,
	`status_canonico` text NOT NULL,
	`visibilidade` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`personagem_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `timeline_fonte_idx` ON `campaign_timeline` (`campaign_id`,`fonte_tipo`,`fonte_id`);--> statement-breakpoint
CREATE INDEX `timeline_campaign_idx` ON `campaign_timeline` (`campaign_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `timeline_ocorrido_idx` ON `campaign_timeline` (`campaign_id`,`ocorrido_em`);--> statement-breakpoint
CREATE INDEX `timeline_entidade_idx` ON `campaign_timeline` (`campaign_id`,`entidade_id`);--> statement-breakpoint
CREATE INDEX `timeline_personagem_idx` ON `campaign_timeline` (`campaign_id`,`personagem_id`);--> statement-breakpoint
CREATE INDEX `timeline_visibilidade_idx` ON `campaign_timeline` (`campaign_id`,`visibilidade`);--> statement-breakpoint
CREATE TABLE `npc_memoria` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`character_id` text NOT NULL,
	`fonte_tipo` text NOT NULL,
	`fonte_id` text NOT NULL,
	`canal` text NOT NULL,
	`confianca` text DEFAULT 'certeza' NOT NULL,
	`adquirido_em` integer NOT NULL,
	`desatualizado_em` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `npc_memoria_fonte_unica_idx` ON `npc_memoria` (`campaign_id`,`character_id`,`fonte_tipo`,`fonte_id`);--> statement-breakpoint
CREATE INDEX `npc_memoria_personagem_idx` ON `npc_memoria` (`campaign_id`,`character_id`);--> statement-breakpoint
CREATE INDEX `npc_memoria_fonte_idx` ON `npc_memoria` (`campaign_id`,`fonte_tipo`,`fonte_id`);