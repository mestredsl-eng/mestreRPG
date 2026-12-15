-- #411 NAV 2b/13b (contrato TG rev3.1 7299170814 + rev3 7251267792):
-- world_places (visibilidade universal; acesso=regra de entrada),
-- travel_requests (pedido→decisão→conclusão; 1 ativo/personagem;
-- teste_conducao_id UNIQUE parcial p/ máquina de condução N1-N5),
-- characters.current_place_id ref fraca (sem FK — restore/order).

CREATE TABLE `travel_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`character_id` text NOT NULL,
	`from_place_id` text,
	`to_place_id` text NOT NULL,
	`modo` text NOT NULL,
	`vehicle_id` text,
	`status` text DEFAULT 'pendente' NOT NULL,
	`solicitado_por` text NOT NULL,
	`decidido_por` text,
	`motivo` text,
	`data` text DEFAULT '{}' NOT NULL,
	`request_id` text,
	`payload_hash` text,
	`teste_conducao_id` text,
	`conducao_estado` text DEFAULT 'nao_exigida' NOT NULL,
	`concluido_em` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`from_place_id`) REFERENCES `world_places`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`to_place_id`) REFERENCES `world_places`(`id`) ON UPDATE no action ON DELETE restrict,
	FOREIGN KEY (`vehicle_id`) REFERENCES `vehicles`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`solicitado_por`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`decidido_por`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`teste_conducao_id`) REFERENCES `tests`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `travel_req_campaign_idx` ON `travel_requests` (`campaign_id`,`status`);--> statement-breakpoint
CREATE INDEX `travel_req_character_idx` ON `travel_requests` (`character_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `travel_req_idem_idx` ON `travel_requests` (`campaign_id`,`request_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `travel_req_ativo_idx` ON `travel_requests` (`character_id`) WHERE status IN ('pendente','autorizado','em_andamento');--> statement-breakpoint
CREATE UNIQUE INDEX `travel_req_teste_idx` ON `travel_requests` (`teste_conducao_id`) WHERE teste_conducao_id IS NOT NULL;--> statement-breakpoint
CREATE TABLE `world_places` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`nome` text NOT NULL,
	`tipo` text NOT NULL,
	`organ_id` text,
	`shop_id` text,
	`territory_id` text,
	`parent_id` text,
	`acesso` text DEFAULT 'livre' NOT NULL,
	`acesso_regra` text,
	`pos_x` real,
	`pos_y` real,
	`mapa_file_id` text,
	`data` text DEFAULT '{}' NOT NULL,
	`arquivado` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`territory_id`) REFERENCES `territories`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `world_places_campaign_idx` ON `world_places` (`campaign_id`);--> statement-breakpoint
CREATE INDEX `world_places_parent_idx` ON `world_places` (`parent_id`);--> statement-breakpoint
ALTER TABLE `characters` ADD `current_place_id` text;