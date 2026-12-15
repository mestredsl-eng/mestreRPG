CREATE TABLE `incidents` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`place_id` text NOT NULL,
	`character_id` text,
	`tipo` text NOT NULL,
	`status` text DEFAULT 'reportado' NOT NULL,
	`gravidade` text DEFAULT 'moderada' NOT NULL,
	`descricao` text,
	`procedure_id` text,
	`custos` text DEFAULT '{}' NOT NULL,
	`despachado_para_id` text,
	`aberto_mundo_ms` integer NOT NULL,
	`fim_mundo_ms` integer,
	`request_id` text,
	`payload_hash` text,
	`data` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `incidents_request_idx` ON `incidents` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `incidents_status_idx` ON `incidents` (`campaign_id`,`status`);--> statement-breakpoint
CREATE INDEX `incidents_place_idx` ON `incidents` (`campaign_id`,`place_id`);