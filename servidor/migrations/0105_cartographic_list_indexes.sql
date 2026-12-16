-- Índices compostos para diretório/mapa, catálogo de loja, histórico de pedidos,
-- inventário e seletores de participantes. Somente estrutura;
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
CREATE INDEX `world_places_campaign_archive_map_created_idx`
  ON `world_places` (`campaign_id`, `arquivado`, `mapa_file_id`, `created_at`, `id`);
--> statement-breakpoint
CREATE INDEX `world_places_campaign_archive_pos_created_idx`
  ON `world_places` (`campaign_id`, `arquivado`, `pos_x`, `created_at`, `id`);
--> statement-breakpoint
CREATE INDEX `shop_orders_character_created_idx`
  ON `shop_orders` (`campaign_id`, `buyer_character_id`, `created_at`, `id`);
--> statement-breakpoint
CREATE INDEX `shop_orders_character_direction_created_idx`
  ON `shop_orders` (`campaign_id`, `buyer_character_id`, `direction`, `created_at`, `id`);
--> statement-breakpoint
CREATE INDEX `inventory_entries_character_name_id_idx`
  ON `inventory_entries` (`character_id`, `name`, `id`);
--> statement-breakpoint
CREATE INDEX `item_templates_campaign_active_name_id_idx`
  ON `item_templates` (`campaign_id`, `is_active`, `name`, `id`);
--> statement-breakpoint
CREATE INDEX `memberships_campaign_status_joined_id_idx`
  ON `memberships` (`campaign_id`, `status`, `joined_at`, `id`);
--> statement-breakpoint
CREATE INDEX `chat_messages_campaign_session_created_idx`
  ON `chat_messages` (`campaign_id`, `session_id`, `created_at`, `id`);
--> statement-breakpoint
CREATE INDEX `tests_campaign_session_created_idx`
  ON `tests` (`campaign_id`, `session_id`, `created_at`, `id`);
--> statement-breakpoint
CREATE INDEX `rolls_campaign_session_created_idx`
  ON `rolls` (`campaign_id`, `session_id`, `created_at`, `id`);
--> statement-breakpoint
CREATE INDEX `audit_logs_campaign_created_id_idx`
  ON `audit_logs` (`campaign_id`, `created_at`, `id`);
--> statement-breakpoint
CREATE INDEX `organs_campaign_name_id_idx`
  ON `public_organs` (`campaign_id`, `nome`, `id`);
--> statement-breakpoint
CREATE INDEX `civil_events_campaign_organ_created_id_idx`
  ON `civil_registry_events` (`campaign_id`, `organ_id`, `created_at`, `id`);
--> statement-breakpoint
CREATE INDEX `civil_events_campaign_character_created_id_idx`
  ON `civil_registry_events` (`campaign_id`, `character_id`, `created_at`, `id`);
--> statement-breakpoint
CREATE INDEX `territories_campaign_nome_id_idx`
  ON `territories` (`campaign_id`, `nome`, `id`);
--> statement-breakpoint
CREATE INDEX `territories_campaign_parent_nome_id_idx`
  ON `territories` (`campaign_id`, `parent_id`, `nome`, `id`);
--> statement-breakpoint
CREATE INDEX `organs_campaign_territory_idx`
  ON `public_organs` (`campaign_id`, `territory_id`);
