-- #411 F6c (Issue #132/#411, contrato TG 7295866399 + caminhos
-- 7296072821 + adjudicações 7295485945/7295595711/7296635518, GO Dono
-- 7296803143). Vagas (job_openings) e candidaturas (job_applications),
-- domínio privado — trilha só audit_logs, zero civil_registry_events.
-- UNIQUE parcial = 1 candidatura pendente por (vaga,personagem);
-- *_request_idx = idempotência requestId (molde employments).
-- employments NÃO é alterada — aceite copia cargo/salário da vaga.
-- Colunas `motivo` (job_applications, recusa ≤500 — projeção §A dos
-- caminhos 7296072821) e `request_id`/`payload_hash` em job_openings
-- (rota §B "requestId+payloadHash opcionais, mesmo molde") são
-- adições justificadas por contradições internas do contrato §1.
CREATE TABLE `job_applications` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`opening_id` text NOT NULL,
	`company_id` text NOT NULL,
	`character_id` text NOT NULL,
	`membership_id` text,
	`status` text DEFAULT 'pendente' NOT NULL,
	`request_id` text,
	`payload_hash` text,
	`motivo` text,
	`decidido_em` integer,
	`decidido_por` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`opening_id`) REFERENCES `job_openings`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`membership_id`) REFERENCES `memberships`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `job_app_pendente_unico_idx` ON `job_applications` (`opening_id`,`character_id`) WHERE status = 'pendente';--> statement-breakpoint
CREATE UNIQUE INDEX `job_app_request_idx` ON `job_applications` (`campaign_id`,`company_id`,`request_id`);--> statement-breakpoint
CREATE INDEX `job_app_opening_status_idx` ON `job_applications` (`opening_id`,`status`);--> statement-breakpoint
CREATE INDEX `job_app_character_idx` ON `job_applications` (`character_id`);--> statement-breakpoint
CREATE INDEX `job_app_company_status_idx` ON `job_applications` (`company_id`,`status`);--> statement-breakpoint
CREATE TABLE `job_openings` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`company_id` text NOT NULL,
	`cargo` text NOT NULL,
	`descricao` text,
	`salary_cents` integer,
	`periodicidade` text,
	`status` text DEFAULT 'aberta' NOT NULL,
	`request_id` text,
	`payload_hash` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `job_opening_request_idx` ON `job_openings` (`campaign_id`,`company_id`,`request_id`);--> statement-breakpoint
CREATE INDEX `job_openings_campaign_company_status_idx` ON `job_openings` (`campaign_id`,`company_id`,`status`);--> statement-breakpoint
CREATE INDEX `job_openings_company_idx` ON `job_openings` (`company_id`);