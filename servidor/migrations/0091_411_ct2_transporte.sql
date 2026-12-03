CREATE TABLE `freight_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`origem_place_id` text NOT NULL,
	`destino_place_id` text NOT NULL,
	`carga_tipo` text NOT NULL,
	`peso_kg` real DEFAULT 0 NOT NULL,
	`recompensa_cents` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'aberta' NOT NULL,
	`vehicle_id` text,
	`driver_character_id` text,
	`contratante_character_id` text,
	`distancia_km` real,
	`inicio_mundo_ms` integer,
	`fim_previsto_mundo_ms` integer,
	`ended_mundo_ms` integer,
	`motivo` text,
	`request_id` text,
	`payload_hash` text,
	`data` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `freight_jobs_request_idx` ON `freight_jobs` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `freight_jobs_status_idx` ON `freight_jobs` (`campaign_id`,`status`);--> statement-breakpoint
CREATE INDEX `freight_jobs_driver_idx` ON `freight_jobs` (`driver_character_id`,`status`);--> statement-breakpoint
CREATE TABLE `transit_routes` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`origem_place_id` text NOT NULL,
	`destino_place_id` text NOT NULL,
	`tipo` text NOT NULL,
	`horarios_mundo_ms` text DEFAULT '[]' NOT NULL,
	`tarifa_cents` integer DEFAULT 0 NOT NULL,
	`capacidade` integer DEFAULT 1 NOT NULL,
	`request_id` text,
	`payload_hash` text,
	`dados` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `transit_routes_request_idx` ON `transit_routes` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `transit_routes_par_idx` ON `transit_routes` (`campaign_id`,`origem_place_id`,`destino_place_id`);