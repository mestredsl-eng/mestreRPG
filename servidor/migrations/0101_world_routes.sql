-- #522 N-MAPA-3: arestas físicas explícitas; separadas de hierarquia,
-- percepção (data.vizinhos) e transporte público programado (transit_routes).
CREATE TABLE `world_routes` (
  `id` text PRIMARY KEY NOT NULL,
  `campaign_id` text NOT NULL,
  `origem_place_id` text NOT NULL,
  `destino_place_id` text NOT NULL,
  `tipo` text NOT NULL,
  `sentido` text DEFAULT 'bidirecional' NOT NULL,
  `acesso` text DEFAULT 'livre' NOT NULL,
  `acesso_regra` text,
  `visibilidade` text DEFAULT 'publica' NOT NULL,
  `mapa_file_id` text,
  `geometria` text DEFAULT '[]' NOT NULL,
  `arquivado` integer DEFAULT false NOT NULL,
  `request_id` text,
  `payload_hash` text,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `world_routes_campaign_archive_idx` ON `world_routes` (`campaign_id`,`arquivado`);
--> statement-breakpoint
CREATE INDEX `world_routes_origin_active_idx` ON `world_routes` (`campaign_id`,`origem_place_id`,`arquivado`);
--> statement-breakpoint
CREATE INDEX `world_routes_dest_active_idx` ON `world_routes` (`campaign_id`,`destino_place_id`,`arquivado`);
--> statement-breakpoint
CREATE UNIQUE INDEX `world_routes_request_idx` ON `world_routes` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;
