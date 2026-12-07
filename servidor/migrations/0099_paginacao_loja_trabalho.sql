-- Índices para leitura paginada de ofertas e vagas por campanha.
CREATE INDEX `shop_offers_campaign_shop_active_created_idx`
  ON `shop_offers` (`campaign_id`, `shop_id`, `is_active`, `created_at`, `id`);
--> statement-breakpoint
CREATE INDEX `job_openings_campaign_status_created_idx`
  ON `job_openings` (`campaign_id`, `status`, `created_at`, `id`);
