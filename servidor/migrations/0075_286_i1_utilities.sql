CREATE TABLE `territory_utilities` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`territory_id` text NOT NULL,
	`tipo` text NOT NULL,
	`status` text DEFAULT 'operante' NOT NULL,
	`gerenciado_por` text NOT NULL,
	`orgao_id` text,
	`company_id` text,
	`cobranca_ativa` integer DEFAULT false NOT NULL,
	`motivo` text,
	`status_desde_mundo_ms` integer,
	`inicio_interrupcao_mundo_ms` integer,
	`fim_previsto_mundo_ms` integer,
	`request_id` text,
	`payload_hash` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`territory_id`) REFERENCES `territories`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`orgao_id`) REFERENCES `public_organs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `territory_utilities_dominio_idx` ON `territory_utilities` (`campaign_id`,`territory_id`,`tipo`);--> statement-breakpoint
CREATE INDEX `territory_utilities_campaign_idx` ON `territory_utilities` (`campaign_id`);