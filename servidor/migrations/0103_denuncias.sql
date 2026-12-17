-- POL-1 (#522, contrato TG 7678118205): denúncia → registro.
-- Relato = afirmação do denunciante, nunca fato; status inicial 'recebida'.
CREATE TABLE `denuncias` (
  `id` text PRIMARY KEY NOT NULL,
  `campaign_id` text NOT NULL,
  `origem_tipo` text NOT NULL,
  `character_id` text,
  `relato` text NOT NULL,
  `tipo_ocorrencia` text NOT NULL,
  `local_place_id` text,
  `ocorrido_em_mundo_ms` integer,
  `registrado_em_mundo_ms` integer NOT NULL,
  `anonima` integer DEFAULT false NOT NULL,
  `status` text DEFAULT 'recebida' NOT NULL,
  `request_id` text,
  `payload_hash` text,
  `dados` text DEFAULT '{}' NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);--> statement-breakpoint
CREATE INDEX `denuncias_campaign_status_idx` ON `denuncias` (`campaign_id`,`status`);--> statement-breakpoint
CREATE INDEX `denuncias_character_idx` ON `denuncias` (`campaign_id`,`character_id`,`registrado_em_mundo_ms`);--> statement-breakpoint
CREATE UNIQUE INDEX `denuncias_request_idx` ON `denuncias` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;
