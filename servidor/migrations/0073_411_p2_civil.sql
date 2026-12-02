CREATE TABLE `properties` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`territory_id` text,
	`world_place_id` text,
	`tipo` text NOT NULL,
	`descricao` text,
	`endereco_livre` text,
	`valor_cents` integer,
	`character_id` text,
	`company_id` text,
	`occupant_character_id` text,
	`aluguel_cents` integer,
	`aluguel_periodicidade` text,
	`status` text DEFAULT 'disponivel' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`occupant_character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "properties_titular_unico" CHECK((character_id IS NOT NULL) + (company_id IS NOT NULL) = 1)
);
--> statement-breakpoint
CREATE INDEX `properties_campaign_idx` ON `properties` (`campaign_id`,`status`);--> statement-breakpoint
CREATE INDEX `properties_territory_idx` ON `properties` (`campaign_id`,`territory_id`);--> statement-breakpoint
CREATE TABLE `property_requests` (
	`campaign_id` text NOT NULL,
	`request_id` text NOT NULL,
	`property_id` text NOT NULL,
	`op` text NOT NULL,
	`payload_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`campaign_id`, `request_id`),
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
