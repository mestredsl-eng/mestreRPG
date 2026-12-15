-- 0062_411_relogio_mundo — relógio lógico de mundo + avanço manual
-- (contrato TG 7271009273 v2; spec TG 7271559136; #411)
--
-- campaign_relogio_mundo: estado por campanha, única fonte de tempo de
-- mundo (acumulado + segmento aberto derivado). relogio_comandos: PK
-- (campaign_id,comando_id) = idempotência do avanço manual do Mestre.
-- internet_patrocinios ganha em_mundo_ms (prazo data_alvo em tempo de
-- mundo) e migracao_estado (backfill conservador — lib/relogio-mundo.ts:
-- restante_wall>0 → em_mundo_ms; <=0/inválido → 'revisao_pendente').

CREATE TABLE `campaign_relogio_mundo` (
	`campaign_id` text PRIMARY KEY NOT NULL,
	`acumulado_ms` integer DEFAULT 0 NOT NULL,
	`segmento_inicio_ms` integer,
	`vivo` integer DEFAULT false NOT NULL,
	`heartbeat_ms` integer DEFAULT 0 NOT NULL,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `relogio_comandos` (
	`campaign_id` text NOT NULL,
	`comando_id` text NOT NULL,
	`tipo` text NOT NULL,
	`duracao_ms` integer NOT NULL,
	`mundo_antes_ms` integer NOT NULL,
	`mundo_depois_ms` integer NOT NULL,
	`ator_id` text,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`campaign_id`, `comando_id`),
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `internet_patrocinios` ADD `em_mundo_ms` integer;--> statement-breakpoint
ALTER TABLE `internet_patrocinios` ADD `migracao_estado` text;