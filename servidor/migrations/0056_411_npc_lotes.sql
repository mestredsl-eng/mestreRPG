CREATE TABLE `npc_lotes` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`request_id` text NOT NULL,
	`status` text DEFAULT 'preparando' NOT NULL,
	`perfil` text NOT NULL,
	`perfil_version` integer DEFAULT 1 NOT NULL,
	`template_version_id` text,
	`regras_fingerprint` text,
	`escopo_json` text DEFAULT '{}' NOT NULL,
	`seed` text NOT NULL,
	`total_planejado` integer NOT NULL,
	`bloco_tamanho` integer NOT NULL,
	`cursor_bloco` integer DEFAULT 0 NOT NULL,
	`cursor_item` integer DEFAULT 0 NOT NULL,
	`processados` integer DEFAULT 0 NOT NULL,
	`falhas` integer DEFAULT 0 NOT NULL,
	`criado_por` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`criado_por`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`template_version_id`) REFERENCES `sheet_versions`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `npc_lotes_request_idx` ON `npc_lotes` (`campaign_id`,`request_id`);--> statement-breakpoint
CREATE INDEX `npc_lotes_status_idx` ON `npc_lotes` (`campaign_id`,`status`);--> statement-breakpoint
CREATE TABLE `npc_lote_itens` (
	`id` text PRIMARY KEY NOT NULL,
	`lote_id` text NOT NULL,
	`indice` integer NOT NULL,
	`chave_item` text NOT NULL,
	`character_id` text,
	`civil_record_id` text,
	`status_item` text DEFAULT 'pendente' NOT NULL,
	`erro` text,
	`processado_em` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`lote_id`) REFERENCES `npc_lotes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`civil_record_id`) REFERENCES `civil_records`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `npc_lote_itens_indice_idx` ON `npc_lote_itens` (`lote_id`,`indice`);--> statement-breakpoint
CREATE UNIQUE INDEX `npc_lote_itens_chave_idx` ON `npc_lote_itens` (`chave_item`);--> statement-breakpoint
CREATE INDEX `npc_lote_itens_status_idx` ON `npc_lote_itens` (`lote_id`,`status_item`);
