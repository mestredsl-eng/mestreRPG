CREATE TABLE `fire_dispatches` (
  `id` text PRIMARY KEY NOT NULL,
  `campaign_id` text NOT NULL,
  `emergency_call_id` text NOT NULL,
  `station_id` text NOT NULL,
  `station_vehicle_id` text NOT NULL,
  `leader_character_id` text NOT NULL,
  `water_stock_id` text NOT NULL,
  `status` text DEFAULT 'despachado' NOT NULL,
  `route_place_ids` text DEFAULT '[]' NOT NULL,
  `route_ids` text DEFAULT '[]' NOT NULL,
  `inicio_mundo_ms` integer NOT NULL,
  `fim_mundo_ms` integer,
  `resultado` text,
  `request_id` text,
  `payload_hash` text,
  `data` text DEFAULT '{}' NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`emergency_call_id`) REFERENCES `emergency_calls`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`station_id`) REFERENCES `fire_stations`(`id`) ON UPDATE no action ON DELETE restrict,
  FOREIGN KEY (`station_vehicle_id`) REFERENCES `fire_station_vehicles`(`id`) ON UPDATE no action ON DELETE restrict,
  FOREIGN KEY (`leader_character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE restrict,
  FOREIGN KEY (`water_stock_id`) REFERENCES `fire_station_stocks`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fire_dispatch_call_idx` ON `fire_dispatches` (`campaign_id`,`emergency_call_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `fire_dispatch_request_idx` ON `fire_dispatches` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX `fire_dispatch_vehicle_active_idx` ON `fire_dispatches` (`campaign_id`,`station_vehicle_id`) WHERE status IN ('despachado','em_campo');
--> statement-breakpoint
CREATE INDEX `fire_dispatch_station_status_idx` ON `fire_dispatches` (`campaign_id`,`station_id`,`status`,`created_at`);
--> statement-breakpoint
CREATE TABLE `fire_dispatch_crew` (
  `id` text PRIMARY KEY NOT NULL,
  `campaign_id` text NOT NULL,
  `dispatch_id` text NOT NULL,
  `crew_member_id` text NOT NULL,
  `character_id` text NOT NULL,
  `funcao` text NOT NULL,
  `qualificacoes` text DEFAULT '[]' NOT NULL,
  `status` text DEFAULT 'reservado' NOT NULL,
  `reservado_mundo_ms` integer NOT NULL,
  `liberado_mundo_ms` integer,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`dispatch_id`) REFERENCES `fire_dispatches`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`crew_member_id`) REFERENCES `fire_station_crew`(`id`) ON UPDATE no action ON DELETE restrict,
  FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fire_dispatch_crew_member_active_idx` ON `fire_dispatch_crew` (`campaign_id`,`crew_member_id`) WHERE status = 'reservado';
--> statement-breakpoint
CREATE UNIQUE INDEX `fire_dispatch_crew_character_active_idx` ON `fire_dispatch_crew` (`campaign_id`,`character_id`) WHERE status = 'reservado';
--> statement-breakpoint
CREATE INDEX `fire_dispatch_crew_dispatch_idx` ON `fire_dispatch_crew` (`campaign_id`,`dispatch_id`,`status`);
