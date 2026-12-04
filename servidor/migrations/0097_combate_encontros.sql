CREATE TABLE `combat_encounters` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`nome` text,
	`estado` text DEFAULT 'ativo' NOT NULL,
	`rodada` integer DEFAULT 1 NOT NULL,
	`iniciativa` text DEFAULT '[]' NOT NULL,
	`ordem` text DEFAULT '[]' NOT NULL,
	`atual` integer,
	`participantes` text DEFAULT '[]' NOT NULL,
	`local` text,
	`request_id` text,
	`payload_hash` text,
	`created_by` text,
	`data` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `combat_encounters_request_idx` ON `combat_encounters` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `combat_encounters_estado_idx` ON `combat_encounters` (`campaign_id`,`estado`);