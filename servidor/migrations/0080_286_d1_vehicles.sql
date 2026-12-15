CREATE TABLE `vehicle_rentals` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`vehicle_id` text NOT NULL,
	`locadora_company_id` text NOT NULL,
	`locatario_character_id` text NOT NULL,
	`inicio_mundo_ms` integer NOT NULL,
	`fim_mundo_ms` integer NOT NULL,
	`diaria_cents` integer NOT NULL,
	`caucao_cents` integer,
	`status` text DEFAULT 'ativa' NOT NULL,
	`km_retirada` integer,
	`estado_retirada` text,
	`data` text DEFAULT '{}' NOT NULL,
	`request_id` text,
	`payload_hash` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`locadora_company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`locatario_character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `vehicle_rental_req_idx` ON `vehicle_rentals` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `vehicle_rental_vehicle_idx` ON `vehicle_rentals` (`vehicle_id`,`status`);--> statement-breakpoint
CREATE INDEX `vehicle_rental_locatario_idx` ON `vehicle_rentals` (`locatario_character_id`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_vehicles` (
	`id` text PRIMARY KEY NOT NULL,
	`character_id` text,
	`owner_type` text,
	`owner_id` text,
	`campaign_id` text NOT NULL,
	`name` text NOT NULL,
	`kind` text,
	`brand` text,
	`model` text,
	`year` integer,
	`color` text,
	`plate` text,
	`serial_number` text,
	`condition` text,
	`value_cents` integer,
	`fuel` text,
	`capacity` text,
	`ownership` text DEFAULT 'propriedade' NOT NULL,
	`data` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "vehicles_owner_type" CHECK(owner_type IS NULL OR owner_type IN ('personagem','empresa'))
);
--> statement-breakpoint
INSERT INTO `__new_vehicles`("id", "character_id", "owner_type", "owner_id", "campaign_id", "name", "kind", "brand", "model", "year", "color", "plate", "serial_number", "condition", "value_cents", "fuel", "capacity", "ownership", "data", "created_at", "updated_at") SELECT "id", "character_id", 'personagem', "character_id", "campaign_id", "name", "kind", "brand", "model", "year", "color", "plate", "serial_number", "condition", "value_cents", "fuel", "capacity", "ownership", "data", "created_at", "updated_at" FROM `vehicles`;--> statement-breakpoint
DROP TABLE `vehicles`;--> statement-breakpoint
ALTER TABLE `__new_vehicles` RENAME TO `vehicles`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `vehicles_char_idx` ON `vehicles` (`character_id`);