-- 0061_411_trilha-imutavel — P1-2 (#411, desenho corrigido TG+GerExec 7260932015)
--
-- Trilha civil append-only de verdade:
--  1. trilha_controle: singleton (CHECK id=1) com flag bypass — lida por
--     trigger do schema main (TEMP não persistia entre conexões — correção
--     obrigatória do Dono 7260900025).
--  2. civil_registry_events perde as FKs de ENTIDADE (organ_id/ator_id/
--     character_id viram referência suave): ON DELETE SET NULL dispararia
--     UPDATE nesta tabela e o trigger no_update abortaria a exclusão
--     legítima do personagem (provado: ações de FK disparam triggers no
--     SQLite). A trilha é fato histórico — o id permanece após a remoção
--     da entidade (entidade_id já era texto puro). campaign_id mantém
--     cascade: a campanha é a raiz de propriedade da trilha.
--  3. triggers persistentes: UPDATE sempre aborta (append-only total —
--     correção é evento novo); DELETE aborta salvo bypass=1 commitado na
--     mesma tx por comBypassTrilha (restore substitutivo / delete de
--     campanha — caminhos autorizados auditados).
CREATE TABLE `trilha_controle` (
	`id` integer PRIMARY KEY NOT NULL CHECK (`id` = 1),
	`bypass` integer DEFAULT false NOT NULL CHECK (`bypass` IN (0, 1))
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_civil_registry_events` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`organ_id` text,
	`ator_id` text,
	`character_id` text,
	`acao` text NOT NULL,
	`entidade` text NOT NULL,
	`entidade_id` text NOT NULL,
	`antes` text,
	`depois` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_civil_registry_events`("id", "campaign_id", "organ_id", "ator_id", "character_id", "acao", "entidade", "entidade_id", "antes", "depois", "created_at") SELECT "id", "campaign_id", "organ_id", "ator_id", "character_id", "acao", "entidade", "entidade_id", "antes", "depois", "created_at" FROM `civil_registry_events`;--> statement-breakpoint
DROP TABLE `civil_registry_events`;--> statement-breakpoint
ALTER TABLE `__new_civil_registry_events` RENAME TO `civil_registry_events`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `civil_events_campaign_idx` ON `civil_registry_events` (`campaign_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `civil_events_organ_idx` ON `civil_registry_events` (`organ_id`,`created_at`);--> statement-breakpoint
INSERT INTO `trilha_controle` (`id`, `bypass`) VALUES (1, false);--> statement-breakpoint
CREATE TRIGGER `civil_events_no_update` BEFORE UPDATE ON `civil_registry_events`
BEGIN SELECT RAISE(ABORT, 'trilha_imutavel'); END;--> statement-breakpoint
CREATE TRIGGER `civil_events_no_delete` BEFORE DELETE ON `civil_registry_events`
WHEN COALESCE((SELECT `bypass` FROM `trilha_controle` WHERE `id` = 1), 0) = 0
BEGIN SELECT RAISE(ABORT, 'trilha_imutavel'); END;
--> statement-breakpoint
CREATE TRIGGER `trilha_controle_no_delete` BEFORE DELETE ON `trilha_controle`
BEGIN SELECT RAISE(ABORT, 'trilha_controle_imutavel'); END;
