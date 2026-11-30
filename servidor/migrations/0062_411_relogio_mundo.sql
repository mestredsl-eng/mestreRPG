-- 0062_411_relogio_mundo — relógio lógico de mundo + avanço manual (contrato TG 7271009273)
--
-- campaign_relogio_mundo: estado persistido por campanha, única fonte de
-- tempo de mundo (acumulado + segmento aberto derivado). relogio_comandos:
-- idempotência do avanço manual do Mestre. internet_patrocinios ganha
-- em_mundo_ms (prazo data_alvo em tempo de mundo) e migracao_estado
-- (backfill conservador executado em código no boot — lib/relogio-mundo.ts:
-- restante_wall>0 → em_mundo_ms; <=0/inválido → 'revisao_pendente').

CREATE TABLE `campaign_relogio_mundo` (
	`campaign_id` text PRIMARY KEY NOT NULL,
	`acumulado_ms` integer DEFAULT 0 NOT NULL,
	`segmento_inicio_ms` integer,
	`vivo` integer DEFAULT false NOT NULL,
	`heartbeat_ms` integer,
	`atualizado_em` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `relogio_comandos` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`comando_id` text NOT NULL,
	`tipo` text NOT NULL,
	`duracao_ms` integer NOT NULL,
	`mundo_antes_ms` integer NOT NULL,
	`mundo_depois_ms` integer NOT NULL,
	`resultado` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `relogio_comandos_camp_cmd_idx` ON `relogio_comandos` (`campaign_id`,`comando_id`);--> statement-breakpoint
ALTER TABLE `internet_patrocinios` ADD `em_mundo_ms` integer;--> statement-breakpoint
ALTER TABLE `internet_patrocinios` ADD `migracao_estado` text;