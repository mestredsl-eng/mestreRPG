CREATE TABLE `fire_place_profiles` (
  `id` text PRIMARY KEY NOT NULL,
  `campaign_id` text NOT NULL,
  `place_id` text NOT NULL,
  `carga_combustivel` integer DEFAULT 0 NOT NULL,
  `resistencia_ignicao` integer DEFAULT 100 NOT NULL,
  `geracao_fumaca` integer DEFAULT 0 NOT NULL,
  `geracao_calor` integer DEFAULT 0 NOT NULL,
  `geracao_gases` integer DEFAULT 0 NOT NULL,
  `data` text DEFAULT '{}' NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`place_id`) REFERENCES `world_places`(`id`) ON UPDATE no action ON DELETE restrict,
  CONSTRAINT `fire_place_profiles_fuel_range` CHECK (`carga_combustivel` BETWEEN 0 AND 100),
  CONSTRAINT `fire_place_profiles_ignition_range` CHECK (`resistencia_ignicao` BETWEEN 0 AND 100),
  CONSTRAINT `fire_place_profiles_smoke_range` CHECK (`geracao_fumaca` BETWEEN 0 AND 5),
  CONSTRAINT `fire_place_profiles_heat_range` CHECK (`geracao_calor` BETWEEN 0 AND 5),
  CONSTRAINT `fire_place_profiles_gas_range` CHECK (`geracao_gases` BETWEEN 0 AND 5)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fire_place_profiles_place_idx` ON `fire_place_profiles` (`campaign_id`,`place_id`);
--> statement-breakpoint
CREATE INDEX `fire_place_profiles_campaign_fuel_idx` ON `fire_place_profiles` (`campaign_id`,`carga_combustivel`);
--> statement-breakpoint
CREATE TABLE `fire_route_profiles` (
  `id` text PRIMARY KEY NOT NULL,
  `campaign_id` text NOT NULL,
  `route_id` text NOT NULL,
  `propagacao_fogo` integer DEFAULT 0 NOT NULL,
  `propagacao_fumaca` integer DEFAULT 0 NOT NULL,
  `propagacao_calor` integer DEFAULT 0 NOT NULL,
  `propagacao_gases` integer DEFAULT 0 NOT NULL,
  `data` text DEFAULT '{}' NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`route_id`) REFERENCES `world_routes`(`id`) ON UPDATE no action ON DELETE restrict,
  CONSTRAINT `fire_route_profiles_fire_range` CHECK (`propagacao_fogo` BETWEEN 0 AND 100),
  CONSTRAINT `fire_route_profiles_smoke_range` CHECK (`propagacao_fumaca` BETWEEN 0 AND 100),
  CONSTRAINT `fire_route_profiles_heat_range` CHECK (`propagacao_calor` BETWEEN 0 AND 100),
  CONSTRAINT `fire_route_profiles_gas_range` CHECK (`propagacao_gases` BETWEEN 0 AND 100)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fire_route_profiles_route_idx` ON `fire_route_profiles` (`campaign_id`,`route_id`);
--> statement-breakpoint
CREATE INDEX `fire_route_profiles_campaign_idx` ON `fire_route_profiles` (`campaign_id`,`id`);
--> statement-breakpoint
CREATE TABLE `fire_incidents` (
  `id` text PRIMARY KEY NOT NULL,
  `campaign_id` text NOT NULL,
  `emergency_call_id` text NOT NULL,
  `place_id` text NOT NULL,
  `status` text DEFAULT 'ativo' NOT NULL,
  `intensidade` integer DEFAULT 1 NOT NULL,
  `inicio_mundo_ms` integer NOT NULL,
  `ultimo_tick_mundo_ms` integer NOT NULL,
  `fim_mundo_ms` integer,
  `data` text DEFAULT '{}' NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`emergency_call_id`) REFERENCES `emergency_calls`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`place_id`) REFERENCES `world_places`(`id`) ON UPDATE no action ON DELETE restrict,
  CONSTRAINT `fire_incidents_intensity_range` CHECK (`intensidade` BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fire_incidents_call_idx` ON `fire_incidents` (`campaign_id`,`emergency_call_id`);
--> statement-breakpoint
CREATE INDEX `fire_incidents_active_tick_idx` ON `fire_incidents` (`campaign_id`,`status`,`ultimo_tick_mundo_ms`,`id`);
--> statement-breakpoint
CREATE INDEX `fire_incidents_place_status_idx` ON `fire_incidents` (`campaign_id`,`place_id`,`status`);
--> statement-breakpoint
CREATE TABLE `fire_hazards` (
  `id` text PRIMARY KEY NOT NULL,
  `campaign_id` text NOT NULL,
  `fire_incident_id` text NOT NULL,
  `place_id` text NOT NULL,
  `tipo` text NOT NULL,
  `nivel` integer NOT NULL,
  `primeiro_mundo_ms` integer NOT NULL,
  `atualizado_mundo_ms` integer NOT NULL,
  `data` text DEFAULT '{}' NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`fire_incident_id`) REFERENCES `fire_incidents`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`place_id`) REFERENCES `world_places`(`id`) ON UPDATE no action ON DELETE restrict,
  CONSTRAINT `fire_hazards_level_range` CHECK (`nivel` BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fire_hazards_incident_place_type_idx` ON `fire_hazards` (`campaign_id`,`fire_incident_id`,`place_id`,`tipo`);
--> statement-breakpoint
CREATE INDEX `fire_hazards_place_idx` ON `fire_hazards` (`campaign_id`,`place_id`,`tipo`,`nivel`);
--> statement-breakpoint
CREATE INDEX `fire_hazards_incident_type_tick_idx` ON `fire_hazards` (`campaign_id`,`fire_incident_id`,`tipo`,`atualizado_mundo_ms`);
