CREATE TABLE `company_licenses` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`company_id` text NOT NULL,
	`organ_id` text,
	`tipo_licenca` text NOT NULL,
	`numero` text,
	`status` text DEFAULT 'pedida' NOT NULL,
	`pedida_mundo_ms` integer NOT NULL,
	`decidida_mundo_ms` integer,
	`validade_mundo_ms` integer,
	`taxa_cents` integer,
	`procedure_id` text,
	`motivo` text,
	`dados` text DEFAULT '{}' NOT NULL,
	`request_id` text,
	`payload_hash` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `company_licenses_request_idx` ON `company_licenses` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `company_licenses_company_idx` ON `company_licenses` (`campaign_id`,`company_id`,`status`);