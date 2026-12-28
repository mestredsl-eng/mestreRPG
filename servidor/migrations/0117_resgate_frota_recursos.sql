CREATE TABLE `fire_station_vehicles` (
  `id` text PRIMARY KEY NOT NULL,
  `campaign_id` text NOT NULL,
  `station_id` text NOT NULL,
  `vehicle_id` text NOT NULL,
  `funcao` text NOT NULL,
  `status` text DEFAULT 'operacional' NOT NULL,
  `qualificacoes` text DEFAULT '[]' NOT NULL,
  `data` text DEFAULT '{}' NOT NULL,
  `request_id` text,
  `payload_hash` text,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`station_id`) REFERENCES `fire_stations`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fire_station_vehicles_request_idx` ON `fire_station_vehicles` (`campaign_id`,`station_id`,`request_id`) WHERE request_id IS NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX `fire_station_vehicles_vehicle_active_idx` ON `fire_station_vehicles` (`campaign_id`,`vehicle_id`) WHERE status != 'desvinculada';
--> statement-breakpoint
CREATE INDEX `fire_station_vehicles_station_status_idx` ON `fire_station_vehicles` (`campaign_id`,`station_id`,`status`);
--> statement-breakpoint
CREATE TABLE `fire_station_stocks` (
  `id` text PRIMARY KEY NOT NULL,
  `campaign_id` text NOT NULL,
  `station_id` text NOT NULL,
  `vehicle_id` text,
  `scope_key` text NOT NULL,
  `codigo` text NOT NULL,
  `nome` text NOT NULL,
  `unidade` text NOT NULL,
  `quantidade` real DEFAULT 0 NOT NULL,
  `data` text DEFAULT '{}' NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`station_id`) REFERENCES `fire_stations`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON UPDATE no action ON DELETE restrict,
  CONSTRAINT `fire_station_stocks_quantidade_nonnegative` CHECK (`quantidade` >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fire_station_stocks_scope_code_idx` ON `fire_station_stocks` (`campaign_id`,`station_id`,`scope_key`,`codigo`);
--> statement-breakpoint
CREATE INDEX `fire_station_stocks_station_idx` ON `fire_station_stocks` (`campaign_id`,`station_id`,`id`);
--> statement-breakpoint
CREATE INDEX `fire_station_stocks_vehicle_idx` ON `fire_station_stocks` (`vehicle_id`);
--> statement-breakpoint
CREATE TABLE `fire_station_resource_movements` (
  `id` text PRIMARY KEY NOT NULL,
  `campaign_id` text NOT NULL,
  `station_id` text NOT NULL,
  `stock_id` text NOT NULL,
  `actor_id` text,
  `tipo` text NOT NULL,
  `quantidade` real NOT NULL,
  `saldo_antes` real NOT NULL,
  `saldo_depois` real NOT NULL,
  `motivo` text NOT NULL,
  `request_id` text,
  `payload_hash` text,
  `created_at` integer NOT NULL,
  FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`station_id`) REFERENCES `fire_stations`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`stock_id`) REFERENCES `fire_station_stocks`(`id`) ON UPDATE no action ON DELETE restrict,
  FOREIGN KEY (`actor_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
  CONSTRAINT `fire_station_resource_movements_quantity_positive` CHECK (`quantidade` > 0),
  CONSTRAINT `fire_station_resource_movements_balance_nonnegative` CHECK (`saldo_antes` >= 0 AND `saldo_depois` >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fire_station_resource_movements_request_idx` ON `fire_station_resource_movements` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `fire_station_resource_movements_stock_created_idx` ON `fire_station_resource_movements` (`campaign_id`,`stock_id`,`created_at`,`id`);
--> statement-breakpoint
CREATE INDEX `fire_station_resource_movements_station_created_idx` ON `fire_station_resource_movements` (`campaign_id`,`station_id`,`created_at`,`id`);
