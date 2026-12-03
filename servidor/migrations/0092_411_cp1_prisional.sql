CREATE TABLE `prison_records` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`character_id` text NOT NULL,
	`legal_case_id` text,
	`unidade_place_id` text NOT NULL,
	`status` text DEFAULT 'preventiva' NOT NULL,
	`inicio_mundo_ms` integer NOT NULL,
	`fim_previsto_mundo_ms` integer,
	`faltam_dias` integer,
	`request_id` text,
	`payload_hash` text,
	`data` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `prison_records_request_idx` ON `prison_records` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `prison_records_status_idx` ON `prison_records` (`campaign_id`,`status`);--> statement-breakpoint
CREATE INDEX `prison_records_char_idx` ON `prison_records` (`character_id`,`status`);