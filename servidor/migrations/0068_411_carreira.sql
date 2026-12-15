CREATE TABLE `org_member_avaliacoes` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`organ_id` text NOT NULL,
	`member_id` text NOT NULL,
	`avaliado_em` integer NOT NULL,
	`periodo` text NOT NULL,
	`resultado` text NOT NULL,
	`justificativa` text NOT NULL,
	`avaliador_id` text,
	`character_id` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organ_id`) REFERENCES `public_organs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`member_id`) REFERENCES `org_members`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`avaliador_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `org_avalacoes_member_idx` ON `org_member_avaliacoes` (`organ_id`,`member_id`);--> statement-breakpoint
CREATE INDEX `org_avalacoes_campaign_idx` ON `org_member_avaliacoes` (`campaign_id`);--> statement-breakpoint
-- Append-only (contrato TG 7298291059 §2 + GO Dono 7298456382):
-- avaliações são registro institucional imutável — correção é NOVA
-- avaliação. Mesmo mecanismo da #435: no_update sempre aborta;
-- no_delete aborta quando trilha_controle.bypass = 0 (restore usa
-- comBypassTrilha → bypass=1 → DELETE permitido só no restore).
CREATE TRIGGER `org_avalacoes_no_update` BEFORE UPDATE ON `org_member_avaliacoes`
BEGIN SELECT RAISE(ABORT, 'org_avalacoes_imutavel'); END;--> statement-breakpoint
CREATE TRIGGER `org_avalacoes_no_delete` BEFORE DELETE ON `org_member_avaliacoes`
WHEN COALESCE((SELECT `bypass` FROM `trilha_controle` WHERE `id` = 1), 0) = 0
BEGIN SELECT RAISE(ABORT, 'org_avalacoes_imutavel'); END;
