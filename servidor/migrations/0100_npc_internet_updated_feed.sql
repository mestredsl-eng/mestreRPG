-- Cursor de notícias NPC usa updated_at para detectar restaurações e republicações.
CREATE INDEX `internet_publicacoes_npc_updated_feed_idx`
  ON `internet_publicacoes` (`campaign_id`, `tipo`, `status`, `updated_at`, `id`);
