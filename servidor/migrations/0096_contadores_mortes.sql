CREATE TABLE `death_occurrences` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`victim_character_id` text NOT NULL,
	`morte_em` text NOT NULL,
	`especie_rotulo` text,
	`categoria` text,
	`causa` text,
	`estado` text DEFAULT 'ativa' NOT NULL,
	`atribuicoes_json` text DEFAULT '[]' NOT NULL,
	`request_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `death_occurrences_unica_idx` ON `death_occurrences` (`campaign_id`,`victim_character_id`,`morte_em`);--> statement-breakpoint
CREATE INDEX `death_occurrences_vitima_idx` ON `death_occurrences` (`campaign_id`,`victim_character_id`);--> statement-breakpoint
CREATE INDEX `death_occurrences_request_idx` ON `death_occurrences` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;