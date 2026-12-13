CREATE TABLE `map_markers` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`tipo` text NOT NULL,
	`titulo` text NOT NULL,
	`descricao` text DEFAULT '' NOT NULL,
	`place_id` text,
	`death_occurrence_id` text,
	`pos_x` real,
	`pos_y` real,
	`visibilidade` text DEFAULT 'mestre' NOT NULL,
	`descoberto_por` text DEFAULT '[]' NOT NULL,
	`arquivado` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `map_markers_campaign_idx` ON `map_markers` (`campaign_id`,`id`);
