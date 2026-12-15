-- F5a (#411): Motor de Procedimentos Públicos — procedures (catálogo do órgão,
-- sem trilha civil) + procedure_requests (protocolo AAAA-NNNN, ciclo
-- protocolo→triagem→em_analise→deferido|indeferido, recurso/cancelar/anular).
-- Trilha única em civil_registry_events (7 verbos procedimento.*);
-- índice parcial UNIQUE = anti-duplicidade 1 pedido em andamento por
-- (procedureId,characterId). Contrato TG v1.2 7264334383 + v1.2.1.

CREATE TABLE `procedure_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`procedure_id` text NOT NULL,
	`organ_id` text NOT NULL,
	`character_id` text NOT NULL,
	`membership_id` text,
	`status` text DEFAULT 'protocolo' NOT NULL,
	`protocolo` text NOT NULL,
	`dados` text DEFAULT '{}' NOT NULL,
	`resultado` text,
	`taxa_cents` integer DEFAULT 0 NOT NULL,
	`taxa_status` text DEFAULT 'pendente' NOT NULL,
	`decidido_por` text,
	`decidido_em` integer,
	`motivo` text,
	`recurso_de` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`procedure_id`) REFERENCES `procedures`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organ_id`) REFERENCES `public_organs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`membership_id`) REFERENCES `memberships`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`decidido_por`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `proc_req_protocolo_idx` ON `procedure_requests` (`campaign_id`,`organ_id`,`protocolo`);--> statement-breakpoint
CREATE UNIQUE INDEX `proc_req_andamento_idx` ON `procedure_requests` (`procedure_id`,`character_id`) WHERE status IN ('protocolo','triagem','em_analise','aguardando_complemento','recurso');--> statement-breakpoint
CREATE INDEX `proc_req_campaign_idx` ON `procedure_requests` (`campaign_id`,`status`);--> statement-breakpoint
CREATE INDEX `proc_req_procedure_idx` ON `procedure_requests` (`procedure_id`);--> statement-breakpoint
CREATE INDEX `proc_req_character_idx` ON `procedure_requests` (`character_id`);--> statement-breakpoint
CREATE INDEX `proc_req_organ_idx` ON `procedure_requests` (`organ_id`,`status`);--> statement-breakpoint
CREATE TABLE `procedures` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`organ_id` text NOT NULL,
	`tipo` text NOT NULL,
	`nome` text NOT NULL,
	`descricao` text,
	`requisitos` text DEFAULT '[]' NOT NULL,
	`taxa_cents` integer DEFAULT 0 NOT NULL,
	`prazo_dias` integer,
	`status` text DEFAULT 'ativo' NOT NULL,
	`data` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`organ_id`) REFERENCES `public_organs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `procedures_campaign_idx` ON `procedures` (`campaign_id`);--> statement-breakpoint
CREATE INDEX `procedures_organ_idx` ON `procedures` (`organ_id`);