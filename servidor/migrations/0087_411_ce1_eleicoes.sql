CREATE TABLE `ballots` (
	`id` text PRIMARY KEY NOT NULL,
	`election_id` text NOT NULL,
	`voter_character_id` text NOT NULL,
	`candidate_character_id` text NOT NULL,
	`cast_mundo_ms` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`election_id`) REFERENCES `elections`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`voter_character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`candidate_character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ballots_voto_unico_idx` ON `ballots` (`election_id`,`voter_character_id`);--> statement-breakpoint
CREATE INDEX `ballots_election_idx` ON `ballots` (`election_id`);--> statement-breakpoint
CREATE TABLE `elections` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`territory_id` text NOT NULL,
	`tipo` text NOT NULL,
	`titulo` text NOT NULL,
	`status` text DEFAULT 'convocatoria' NOT NULL,
	`inicio_mundo_ms` integer NOT NULL,
	`fim_mundo_ms` integer NOT NULL,
	`candidatos` text DEFAULT '[]' NOT NULL,
	`vencedores` text,
	`request_id` text,
	`payload_hash` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`territory_id`) REFERENCES `territories`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `elections_request_idx` ON `elections` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `elections_territory_idx` ON `elections` (`campaign_id`,`territory_id`,`status`);