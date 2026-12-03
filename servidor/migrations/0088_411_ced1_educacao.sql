CREATE TABLE `certificates` (
	`id` text PRIMARY KEY NOT NULL,
	`character_id` text NOT NULL,
	`course_id` text NOT NULL,
	`codigo` text NOT NULL,
	`emitido_mundo_ms` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `certificates_codigo_idx` ON `certificates` (`codigo`);--> statement-breakpoint
CREATE INDEX `certificates_character_idx` ON `certificates` (`character_id`);--> statement-breakpoint
CREATE TABLE `courses` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`world_place_id` text,
	`titulo` text NOT NULL,
	`disciplina` text NOT NULL,
	`nivel` text NOT NULL,
	`duracao_mundo_horas` integer NOT NULL,
	`custo_cents` integer,
	`dados` text DEFAULT '{}' NOT NULL,
	`request_id` text,
	`payload_hash` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`world_place_id`) REFERENCES `world_places`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `courses_campaign_idx` ON `courses` (`campaign_id`);--> statement-breakpoint
CREATE TABLE `enrollments` (
	`id` text PRIMARY KEY NOT NULL,
	`course_id` text NOT NULL,
	`character_id` text NOT NULL,
	`status` text DEFAULT 'matriculado' NOT NULL,
	`inicio_mundo_ms` integer NOT NULL,
	`fim_mundo_ms` integer NOT NULL,
	`certificate_id` text,
	`dados` text DEFAULT '{}' NOT NULL,
	`request_id` text,
	`payload_hash` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `enrollments_ativa_idx` ON `enrollments` (`course_id`,`character_id`) WHERE status IN ('matriculado','cursando');--> statement-breakpoint
CREATE INDEX `enrollments_character_idx` ON `enrollments` (`character_id`,`status`);