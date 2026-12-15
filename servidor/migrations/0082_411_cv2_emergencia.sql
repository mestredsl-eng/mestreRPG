CREATE TABLE `emergency_calls` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`place_id` text NOT NULL,
	`character_id` text,
	`tipo` text NOT NULL,
	`status` text DEFAULT 'aberto' NOT NULL,
	`despachado_para_id` text,
	`despachado_para_tipo` text,
	`custo_cents` integer,
	`cobrar_cidadao` integer DEFAULT false NOT NULL,
	`descricao` text,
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
CREATE UNIQUE INDEX `emergency_calls_request_idx` ON `emergency_calls` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `emergency_calls_status_idx` ON `emergency_calls` (`campaign_id`,`status`);--> statement-breakpoint
CREATE INDEX `emergency_calls_place_idx` ON `emergency_calls` (`campaign_id`,`place_id`);