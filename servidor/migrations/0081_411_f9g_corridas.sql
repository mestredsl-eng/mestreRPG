CREATE TABLE `ride_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`passageiro_character_id` text NOT NULL,
	`motorista_character_id` text,
	`origem_place_id` text NOT NULL,
	`destino_place_id` text NOT NULL,
	`distancia_km` real NOT NULL,
	`tarifa_cents` integer NOT NULL,
	`comissao_cents` integer NOT NULL,
	`status` text DEFAULT 'solicitada' NOT NULL,
	`aceite_ate_mundo_ms` integer,
	`inicio_mundo_ms` integer,
	`fim_previsto_mundo_ms` integer,
	`started_mundo_ms` integer,
	`ended_mundo_ms` integer,
	`cancelamento_cents` integer DEFAULT 0 NOT NULL,
	`motivo` text,
	`plataforma_company_id` text NOT NULL,
	`request_id` text,
	`payload_hash` text,
	`data` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ride_requests_request_idx` ON `ride_requests` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `ride_requests_status_idx` ON `ride_requests` (`campaign_id`,`status`);--> statement-breakpoint
CREATE INDEX `ride_requests_motorista_idx` ON `ride_requests` (`motorista_character_id`,`status`);--> statement-breakpoint
CREATE INDEX `ride_requests_passageiro_idx` ON `ride_requests` (`campaign_id`,`passageiro_character_id`);