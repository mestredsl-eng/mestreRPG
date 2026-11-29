CREATE TABLE `internet_publicacao_fontes` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`publicacao_id` text NOT NULL,
	`fonte_tipo` text NOT NULL,
	`fonte_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`publicacao_id`) REFERENCES `internet_publicacoes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `internet_pub_fontes_unica_idx` ON `internet_publicacao_fontes` (`campaign_id`,`publicacao_id`,`fonte_tipo`,`fonte_id`);--> statement-breakpoint
CREATE INDEX `internet_pub_fontes_pub_idx` ON `internet_publicacao_fontes` (`publicacao_id`);--> statement-breakpoint
CREATE INDEX `internet_pub_fontes_fonte_idx` ON `internet_publicacao_fontes` (`campaign_id`,`fonte_tipo`,`fonte_id`);--> statement-breakpoint
CREATE TABLE `npc_pautas` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`evento_ref` text NOT NULL,
	`personagem_id` text NOT NULL,
	`status` text DEFAULT 'aberta' NOT NULL,
	`publicacao_id` text,
	`criado_por` text,
	`publicada_em` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`personagem_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`publicacao_id`) REFERENCES `internet_publicacoes`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`criado_por`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `npc_pautas_dedupe_idx` ON `npc_pautas` (`campaign_id`,`evento_ref`,`personagem_id`);--> statement-breakpoint
CREATE INDEX `npc_pautas_status_idx` ON `npc_pautas` (`campaign_id`,`status`);--> statement-breakpoint
CREATE INDEX `npc_pautas_evento_idx` ON `npc_pautas` (`campaign_id`,`evento_ref`);--> statement-breakpoint
ALTER TABLE `internet_publicacoes` ADD `orgao_emissor_id` text REFERENCES public_organs(id);--> statement-breakpoint
ALTER TABLE `internet_publicacoes` ADD `corrige_publicacao_id` text REFERENCES internet_publicacoes(id);--> statement-breakpoint
CREATE INDEX `internet_publicacoes_orgao_idx` ON `internet_publicacoes` (`orgao_emissor_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `internet_publicacoes_npc_fonte_idx` ON `internet_publicacoes` (`campaign_id`,`fonte_ref`) WHERE origem = 'npc' AND fonte_ref IS NOT NULL;