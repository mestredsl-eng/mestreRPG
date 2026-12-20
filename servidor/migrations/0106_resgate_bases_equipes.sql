CREATE TABLE `fire_stations` (
  `id` text PRIMARY KEY NOT NULL,
  `campaign_id` text NOT NULL,
  `nome` text NOT NULL,
  `place_id` text NOT NULL,
  `territory_id` text,
  `company_id` text,
  `cobertura_territorios` text DEFAULT '[]' NOT NULL,
  `status` text DEFAULT 'ativo' NOT NULL,
  `request_id` text,
  `payload_hash` text,
  `data` text DEFAULT '{}' NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`territory_id`) REFERENCES `territories`(`id`) ON UPDATE no action ON DELETE set null,
  FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fire_stations_request_idx` ON `fire_stations` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX `fire_stations_active_place_idx` ON `fire_stations` (`campaign_id`,`place_id`) WHERE status IN ('ativo','suspenso');
--> statement-breakpoint
CREATE INDEX `fire_stations_campaign_status_idx` ON `fire_stations` (`campaign_id`,`status`,`id`);
--> statement-breakpoint
CREATE INDEX `fire_stations_company_idx` ON `fire_stations` (`company_id`,`status`);
--> statement-breakpoint
CREATE TABLE `fire_station_crew` (
  `id` text PRIMARY KEY NOT NULL,
  `campaign_id` text NOT NULL,
  `station_id` text NOT NULL,
  `character_id` text NOT NULL,
  `employment_id` text,
  `funcao` text NOT NULL,
  `qualificacoes` text DEFAULT '[]' NOT NULL,
  `escala` text DEFAULT '{}' NOT NULL,
  `status` text DEFAULT 'ativo' NOT NULL,
  `inicio_mundo_ms` integer NOT NULL,
  `fim_mundo_ms` integer,
  `request_id` text,
  `payload_hash` text,
  `data` text DEFAULT '{}' NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`station_id`) REFERENCES `fire_stations`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`employment_id`) REFERENCES `employments`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fire_station_crew_request_idx` ON `fire_station_crew` (`campaign_id`,`station_id`,`request_id`) WHERE request_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX `fire_station_crew_active_person_idx` ON `fire_station_crew` (`campaign_id`,`station_id`,`character_id`) WHERE status = 'ativo';
--> statement-breakpoint
CREATE INDEX `fire_station_crew_station_status_idx` ON `fire_station_crew` (`campaign_id`,`station_id`,`status`);
--> statement-breakpoint
CREATE INDEX `fire_station_crew_character_status_idx` ON `fire_station_crew` (`campaign_id`,`character_id`,`status`);
