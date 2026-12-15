CREATE TABLE `payroll_obligations` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`company_id` text NOT NULL,
	`employment_id` text NOT NULL,
	`character_id` text NOT NULL,
	`periodicidade` text NOT NULL,
	`period_index` integer NOT NULL,
	`period_start_mundo_ms` integer NOT NULL,
	`period_end_mundo_ms` integer NOT NULL,
	`amount_cents` integer NOT NULL,
	`status` text DEFAULT 'pendente' NOT NULL,
	`settlement_id` text,
	`paid_at_mundo_ms` integer,
	`request_id` text,
	`payload_hash` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`employment_id`) REFERENCES `employments`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payroll_obrigacao_ciclo_idx` ON `payroll_obligations` (`employment_id`,`period_index`);--> statement-breakpoint
CREATE INDEX `payroll_obrigacoes_company_idx` ON `payroll_obligations` (`company_id`,`status`);--> statement-breakpoint
CREATE INDEX `payroll_obrigacoes_character_idx` ON `payroll_obligations` (`character_id`,`status`);--> statement-breakpoint
CREATE INDEX `payroll_obrigacoes_campaign_idx` ON `payroll_obligations` (`campaign_id`,`status`);--> statement-breakpoint
CREATE TABLE `payroll_settlements` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`company_id` text NOT NULL,
	`request_id` text,
	`payload_hash` text,
	`total_cents` integer NOT NULL,
	`obrigacao_ids` text NOT NULL,
	`paid_at_mundo_ms` integer NOT NULL,
	`created_by` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `payroll_settlement_request_idx` ON `payroll_settlements` (`campaign_id`,`company_id`,`request_id`) WHERE request_id IS NOT NULL;--> statement-breakpoint
ALTER TABLE `employments` ADD `inicio_mundo_ms` integer;--> statement-breakpoint
ALTER TABLE `employments` ADD `fim_mundo_ms` integer;