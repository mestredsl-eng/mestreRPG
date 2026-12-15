-- Índices compostos para as consultas keyset do diretório de Lugares,
-- conexões do mapa e seleção de imagens aprovadas. Somente estrutura;
-- nenhum registro da campanha é atualizado ou reescrito.
CREATE INDEX `world_places_campaign_archive_created_idx`
  ON `world_places` (`campaign_id`, `arquivado`, `created_at`, `id`);
--> statement-breakpoint
CREATE INDEX `world_places_campaign_created_idx`
  ON `world_places` (`campaign_id`, `created_at`, `id`);
--> statement-breakpoint
CREATE INDEX `world_routes_campaign_archive_id_idx`
  ON `world_routes` (`campaign_id`, `arquivado`, `id`);
--> statement-breakpoint
CREATE INDEX `files_campaign_status_created_idx`
  ON `files` (`campaign_id`, `status`, `created_at`, `id`);
--> statement-breakpoint
CREATE INDEX `world_places_campaign_archive_map_pos_created_idx`
  ON `world_places` (`campaign_id`, `arquivado`, `mapa_file_id`, `pos_x`, `created_at`, `id`);
--> statement-breakpoint
CREATE INDEX `world_places_campaign_archive_pos_created_idx`
  ON `world_places` (`campaign_id`, `arquivado`, `pos_x`, `created_at`, `id`);
