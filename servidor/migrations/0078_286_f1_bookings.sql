CREATE TABLE `bookings` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`request_id` text,
	`payload_hash` text,
	`resource_type` text NOT NULL,
	`resource_id` text NOT NULL,
	`resource_label` text,
	`customer_type` text NOT NULL,
	`customer_id` text NOT NULL,
	`nome_convidado` text,
	`vagas` integer DEFAULT 1 NOT NULL,
	`capacidade` integer,
	`start_mundo_ms` integer NOT NULL,
	`end_mundo_ms` integer NOT NULL,
	`status` text DEFAULT 'aberta' NOT NULL,
	`preco_centavos` integer,
	`sinal_centavos` integer,
	`conta_destino_id` text,
	`conta_pagadora_id` text,
	`pago_centavos` integer DEFAULT 0 NOT NULL,
	`politica_cancelamento` text,
	`dados_restritos` integer DEFAULT false NOT NULL,
	`dados` text,
	`atendente_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`conta_destino_id`) REFERENCES `financial_accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`conta_pagadora_id`) REFERENCES `financial_accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`atendente_id`) REFERENCES `employments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bookings_request_idx` ON `bookings` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX `bookings_recurso_idx` ON `bookings` (`campaign_id`,`resource_type`,`resource_id`,`status`);--> statement-breakpoint
CREATE INDEX `bookings_cliente_idx` ON `bookings` (`campaign_id`,`customer_type`,`customer_id`);