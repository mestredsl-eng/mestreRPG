-- #411 F6b (Issue #132/#411, contrato TG 7293371618, GO Dono 7293743967)
-- Vínculos empregatícios: employments (characterId + membershipId
-- opcional=NPC) e company_managers (gestor|proprietario, mesmo poder).
-- UNIQUE parcial garante 1 vínculo ativo por (empresa,personagem);
-- employment_request_idx dá idempotência por requestId (Dono
-- 7294056534). F6d (folha via relógio de mundo) fora desta fatia.
CREATE TABLE `company_managers` (
	`id` text PRIMARY KEY NOT NULL,
	`company_id` text NOT NULL,
	`campaign_id` text NOT NULL,
	`membership_id` text NOT NULL,
	`role` text DEFAULT 'gestor' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`membership_id`) REFERENCES `memberships`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `company_manager_unico_idx` ON `company_managers` (`company_id`,`membership_id`);--> statement-breakpoint
CREATE INDEX `company_manager_membership_idx` ON `company_managers` (`membership_id`);--> statement-breakpoint
CREATE TABLE `employments` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`company_id` text NOT NULL,
	`character_id` text NOT NULL,
	`membership_id` text,
	`cargo` text NOT NULL,
	`salary_cents` integer,
	`periodicidade` text,
	`inicio` integer NOT NULL,
	`fim` integer,
	`status` text DEFAULT 'ativo' NOT NULL,
	`request_id` text,
	`payload_hash` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`membership_id`) REFERENCES `memberships`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `employment_ativo_unico_idx` ON `employments` (`company_id`,`character_id`) WHERE status = 'ativo';--> statement-breakpoint
CREATE UNIQUE INDEX `employment_request_idx` ON `employments` (`campaign_id`,`company_id`,`request_id`);--> statement-breakpoint
CREATE INDEX `employments_company_idx` ON `employments` (`company_id`,`status`);--> statement-breakpoint
CREATE INDEX `employments_character_idx` ON `employments` (`character_id`);