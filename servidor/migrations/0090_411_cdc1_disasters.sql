CREATE TABLE `disasters` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`territory_id` text NOT NULL,
	`tipo` text NOT NULL,
	`intensidade` text DEFAULT 'moderada' NOT NULL,
	`status` text DEFAULT 'ativo' NOT NULL,
	`inicio_mundo_ms` integer NOT NULL,
	`fim_mundo_ms` integer,
	`affected_places` text DEFAULT '[]' NOT NULL,
	`custo_cents` integer,
	`request_id` text,
	`payload_hash` text,
	`data` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`territory_id`) REFERENCES `territories`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `disasters_request_idx` ON `disasters` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `disasters_status_idx` ON `disasters` (`campaign_id`,`status`);--> statement-breakpoint
CREATE INDEX `disasters_territory_idx` ON `disasters` (`campaign_id`,`territory_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `fin_accounts_fundo_unico` ON `financial_accounts` (`campaign_id`,`territory_id`) WHERE territory_id IS NOT NULL AND type = 'fundo_emergencia';