-- N-SOCIAL-2: relação explícita entre comentário de NPC e publicação respondida.
-- Não reutiliza corrige_publicacao_id (retificação editorial) nem
-- internet_publicacao_fontes (proveniência factual).
ALTER TABLE `internet_publicacoes`
  ADD `responde_publicacao_id` text
  REFERENCES `internet_publicacoes`(`id`) ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX `internet_publicacoes_responde_idx`
  ON `internet_publicacoes` (`campaign_id`, `responde_publicacao_id`);
