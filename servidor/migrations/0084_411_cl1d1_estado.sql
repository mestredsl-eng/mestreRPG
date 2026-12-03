CREATE TABLE `gazette_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`issue_id` text NOT NULL,
	`tipo` text NOT NULL,
	`ref_tipo` text,
	`ref_id` text,
	`titulo` text NOT NULL,
	`resumo` text,
	`dados` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`issue_id`) REFERENCES `gazette_issues`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `gazette_entries_issue_idx` ON `gazette_entries` (`issue_id`);--> statement-breakpoint
CREATE INDEX `gazette_entries_ref_idx` ON `gazette_entries` (`campaign_id`,`ref_tipo`,`ref_id`);--> statement-breakpoint
CREATE TABLE `gazette_issues` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`numero_seq` integer NOT NULL,
	`data_mundo_ms` integer NOT NULL,
	`status` text DEFAULT 'rascunho' NOT NULL,
	`publicada_em_mundo_ms` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `gazette_issues_seq_idx` ON `gazette_issues` (`campaign_id`,`numero_seq`);--> statement-breakpoint
CREATE INDEX `gazette_issues_dia_idx` ON `gazette_issues` (`campaign_id`,`data_mundo_ms`);--> statement-breakpoint
CREATE TABLE `laws` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`territory_id` text,
	`company_id` text,
	`tipo` text NOT NULL,
	`numero` text NOT NULL,
	`ementa` text NOT NULL,
	`texto` text NOT NULL,
	`status` text DEFAULT 'vigente' NOT NULL,
	`vigente_de_mundo_ms` integer NOT NULL,
	`criada_por` text,
	`request_id` text,
	`payload_hash` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `laws_request_idx` ON `laws` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `laws_scope_idx` ON `laws` (`campaign_id`,`status`,`territory_id`,`tipo`);