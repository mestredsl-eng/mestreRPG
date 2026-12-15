CREATE TABLE `production_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`recipe_id` text NOT NULL,
	`request_id` text,
	`payload_hash` text,
	`status` text DEFAULT 'fila' NOT NULL,
	`executor_type` text NOT NULL,
	`executor_id` text NOT NULL,
	`iniciado_mundo_ms` integer NOT NULL,
	`concluido_mundo_ms` integer NOT NULL,
	`local_type` text,
	`local_id` text,
	`skill_result` text,
	`inputs_snapshot` text,
	`output_destination` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`recipe_id`) REFERENCES `recipes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `production_jobs_request_idx` ON `production_jobs` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `production_jobs_status_idx` ON `production_jobs` (`campaign_id`,`status`,`concluido_mundo_ms`);--> statement-breakpoint
CREATE INDEX `production_jobs_executor_idx` ON `production_jobs` (`campaign_id`,`executor_type`,`executor_id`);--> statement-breakpoint
CREATE TABLE `recipes` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`slug` text NOT NULL,
	`nome` text NOT NULL,
	`domain` text NOT NULL,
	`descricao` text,
	`inputs` text NOT NULL,
	`outputs` text NOT NULL,
	`tempo_mundo_ms` integer NOT NULL,
	`skill` text,
	`rendimento_faixa` text,
	`empresa_id` text,
	`ativo` integer DEFAULT true NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`empresa_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recipes_slug_idx` ON `recipes` (`campaign_id`,`slug`);--> statement-breakpoint
CREATE INDEX `recipes_campaign_idx` ON `recipes` (`campaign_id`,`ativo`);