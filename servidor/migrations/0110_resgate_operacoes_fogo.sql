CREATE TABLE `fire_operations` (
  `id` text PRIMARY KEY NOT NULL,
  `campaign_id` text NOT NULL,
  `fire_incident_id` text NOT NULL,
  `dispatch_id` text NOT NULL,
  `place_id` text NOT NULL,
  `actor_id` text NOT NULL,
  `acao` text NOT NULL,
  `resultado` text NOT NULL,
  `motivo` text NOT NULL,
  `water_stock_id` text,
  `water_litros` real DEFAULT 0 NOT NULL,
  `crew_character_ids` text DEFAULT '[]' NOT NULL,
  `mundo_ms` integer NOT NULL,
  `request_id` text NOT NULL,
  `payload_hash` text NOT NULL,
  `data` text DEFAULT '{}' NOT NULL,
  `created_at` integer NOT NULL,
  FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`fire_incident_id`) REFERENCES `fire_incidents`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`dispatch_id`) REFERENCES `fire_dispatches`(`id`) ON UPDATE no action ON DELETE restrict,
  FOREIGN KEY (`place_id`) REFERENCES `world_places`(`id`) ON UPDATE no action ON DELETE restrict,
  FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE restrict,
  FOREIGN KEY (`water_stock_id`) REFERENCES `fire_station_stocks`(`id`) ON UPDATE no action ON DELETE restrict,
  CONSTRAINT `fire_operations_water_nonnegative` CHECK (`water_litros` >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fire_operations_request_idx` ON `fire_operations` (`campaign_id`,`request_id`);
--> statement-breakpoint
CREATE INDEX `fire_operations_incident_created_idx` ON `fire_operations` (`campaign_id`,`fire_incident_id`,`created_at`,`id`);
--> statement-breakpoint
CREATE INDEX `fire_operations_dispatch_created_idx` ON `fire_operations` (`campaign_id`,`dispatch_id`,`created_at`,`id`);
