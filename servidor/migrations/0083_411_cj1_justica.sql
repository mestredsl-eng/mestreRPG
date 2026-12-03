CREATE TABLE `legal_cases` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`territory_id` text,
	`autor_character_id` text,
	`reu_character_id` text,
	`reu_company_id` text,
	`tipo` text NOT NULL,
	`status` text DEFAULT 'aberto' NOT NULL,
	`titulo` text NOT NULL,
	`descricao` text,
	`decisao` text,
	`multa_cents` integer,
	`pena_mundo_horas` integer,
	`procedure_id` text,
	`request_id` text,
	`payload_hash` text,
	`data` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `legal_cases_request_idx` ON `legal_cases` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `legal_cases_status_idx` ON `legal_cases` (`campaign_id`,`status`);