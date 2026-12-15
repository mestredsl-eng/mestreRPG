CREATE TABLE `bank_loans` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`company_id` text,
	`character_id` text,
	`conta_id` text NOT NULL,
	`lender_company_id` text,
	`principal_cents` integer NOT NULL,
	`juros_bp_ao_periodo` integer DEFAULT 0 NOT NULL,
	`parcelas` integer NOT NULL,
	`pago_cents` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'ativo' NOT NULL,
	`inicio_mundo_ms` integer NOT NULL,
	`dados` text DEFAULT '{}' NOT NULL,
	`request_id` text,
	`payload_hash` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conta_id`) REFERENCES `financial_accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`lender_company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bank_loans_request_idx` ON `bank_loans` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `bank_loans_status_idx` ON `bank_loans` (`campaign_id`,`status`);