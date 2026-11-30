-- F6a (#411): Empresas do setor privado — entidade própria campaign-scoped
-- (companies), NÃO estende shops/public_organs/guilds. shops.companyId =
-- propriedade 1:N; financial_accounts/money_transactions.companyId = 3º
-- titular financeiro (exatamente um de characterId|shopId|companyId,
-- invariante aplicada na camada de app). Extinção é estado lógico.
-- Contrato TG 7289170282 + GO Dono 7289393257. F6b-d (empregos/vagas/
-- payroll) ficam fora desta fatia.

CREATE TABLE `companies` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`name` text NOT NULL,
	`category` text,
	`description` text,
	`status` text DEFAULT 'ativo' NOT NULL,
	`data` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `companies_campaign_idx` ON `companies` (`campaign_id`);--> statement-breakpoint
ALTER TABLE `financial_accounts` ADD `company_id` text REFERENCES companies(id);--> statement-breakpoint
CREATE INDEX `fin_accounts_company_idx` ON `financial_accounts` (`company_id`);--> statement-breakpoint
ALTER TABLE `money_transactions` ADD `company_id` text REFERENCES companies(id);--> statement-breakpoint
CREATE INDEX `money_tx_company_idx` ON `money_transactions` (`company_id`);--> statement-breakpoint
ALTER TABLE `shops` ADD `company_id` text REFERENCES companies(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX `shops_company_idx` ON `shops` (`company_id`);