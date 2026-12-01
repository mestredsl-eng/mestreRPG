CREATE TABLE `fiscal_cobrancas` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`tributo_id` text NOT NULL,
	`territory_id` text NOT NULL,
	`contribuinte_kind` text NOT NULL,
	`contribuinte_id` text NOT NULL,
	`periodo_ano` integer,
	`valor_cents` integer NOT NULL,
	`status` text DEFAULT 'pendente' NOT NULL,
	`erario_account_id` text,
	`pagador_account_id` text,
	`request_id` text,
	`payload_hash` text,
	`vence_mundo_ms` integer,
	`pago_mundo_ms` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tributo_id`) REFERENCES `fiscal_tributos`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`territory_id`) REFERENCES `territories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`erario_account_id`) REFERENCES `financial_accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`pagador_account_id`) REFERENCES `financial_accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `fiscal_cobrancas_territory_idx` ON `fiscal_cobrancas` (`campaign_id`,`territory_id`,`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `fiscal_cobranca_dominio_idx` ON `fiscal_cobrancas` (`campaign_id`,`tributo_id`,`contribuinte_kind`,`contribuinte_id`,IFNULL(`periodo_ano`,-1)) WHERE status != 'cancelado';--> statement-breakpoint
CREATE UNIQUE INDEX `fiscal_cobranca_request_idx` ON `fiscal_cobrancas` (`campaign_id`,`request_id`) WHERE request_id IS NOT NULL;--> statement-breakpoint
CREATE TABLE `fiscal_competencias` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`territory_id` text NOT NULL,
	`cargos_arrecadacao` text DEFAULT '[]' NOT NULL,
	`cargos_gasto` text DEFAULT '[]' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`territory_id`) REFERENCES `territories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fiscal_competencia_territory_idx` ON `fiscal_competencias` (`campaign_id`,`territory_id`);--> statement-breakpoint
CREATE TABLE `fiscal_orcamentos` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`territory_id` text NOT NULL,
	`nome` text NOT NULL,
	`periodo_inicio_mundo_ms` integer NOT NULL,
	`periodo_fim_mundo_ms` integer NOT NULL,
	`valor_dotado_cents` integer NOT NULL,
	`status` text DEFAULT 'vigente' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`territory_id`) REFERENCES `territories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `fiscal_orcamentos_territory_idx` ON `fiscal_orcamentos` (`campaign_id`,`territory_id`,`status`);--> statement-breakpoint
CREATE TABLE `fiscal_tributos` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`territory_id` text NOT NULL,
	`nome` text NOT NULL,
	`descricao` text,
	`base_tipo` text DEFAULT 'ambos' NOT NULL,
	`forma_calculo` text NOT NULL,
	`aliquota_bp` integer,
	`valor_cents` integer,
	`periodicidade` text DEFAULT 'anual' NOT NULL,
	`periodo_ano` integer,
	`status` text DEFAULT 'ativo' NOT NULL,
	`data` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`territory_id`) REFERENCES `territories`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `fiscal_tributos_territory_idx` ON `fiscal_tributos` (`campaign_id`,`territory_id`);--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_financial_accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`character_id` text,
	`shop_id` text,
	`company_id` text,
	`territory_id` text,
	`campaign_id` text NOT NULL,
	`type` text NOT NULL,
	`name` text NOT NULL,
	`institution` text,
	`agency` text,
	`account_number` text,
	`holder` text,
	`currency` text DEFAULT 'BRL' NOT NULL,
	`balance_cents` integer DEFAULT 0 NOT NULL,
	`credit_limit_cents` integer,
	`data` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`territory_id`) REFERENCES `territories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "fin_accounts_titular_unico" CHECK((character_id IS NOT NULL)+(shop_id IS NOT NULL)+(company_id IS NOT NULL)+(territory_id IS NOT NULL) = 1)
);
--> statement-breakpoint
INSERT INTO `__new_financial_accounts`("id", "character_id", "shop_id", "company_id", "campaign_id", "type", "name", "institution", "agency", "account_number", "holder", "currency", "balance_cents", "credit_limit_cents", "data", "created_at", "updated_at") SELECT "id", "character_id", "shop_id", "company_id", "campaign_id", "type", "name", "institution", "agency", "account_number", "holder", "currency", "balance_cents", "credit_limit_cents", "data", "created_at", "updated_at" FROM `financial_accounts`;--> statement-breakpoint
DROP TABLE `financial_accounts`;--> statement-breakpoint
ALTER TABLE `__new_financial_accounts` RENAME TO `financial_accounts`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `fin_accounts_char_idx` ON `financial_accounts` (`character_id`);--> statement-breakpoint
CREATE INDEX `fin_accounts_company_idx` ON `financial_accounts` (`company_id`);--> statement-breakpoint
CREATE INDEX `fin_accounts_territory_idx` ON `financial_accounts` (`territory_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `fin_accounts_territory_unico` ON `financial_accounts` (`campaign_id`,`territory_id`) WHERE territory_id IS NOT NULL AND type = 'tesouraria';--> statement-breakpoint
ALTER TABLE `money_transactions` ADD `territory_id` text REFERENCES territories(id);--> statement-breakpoint
ALTER TABLE `money_transactions` ADD `estorno_de` text;--> statement-breakpoint
CREATE INDEX `money_tx_territory_idx` ON `money_transactions` (`territory_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `money_tx_estorno_idx` ON `money_transactions` (`campaign_id`,`estorno_de`) WHERE estorno_de IS NOT NULL;