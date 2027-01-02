PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_institutions` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`nome` text NOT NULL,
	`tipo` text NOT NULL,
	`unidade` text,
	`descricao` text,
	`endereco` text,
	`territory_id` text,
	`world_place_id` text,
	`mantenedora_nome` text,
	`mantenedora_company_id` text,
	`mantenedora_organ_id` text,
	`responsavel_nome` text,
	`responsavel_character_id` text,
	`capacidade_total` integer,
	`acessibilidade` text,
	`horarios` text,
	`estado_operacional` text NOT NULL,
	`notas_mestre` text,
	`arquivado` integer DEFAULT false NOT NULL,
	`versao` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "institutions_tipo_check" CHECK("__new_institutions"."tipo" in ('escola','universidade','biblioteca','centro_cultural','museu','cinema','teatro','casa_espetaculo','estadio','academia','clube','associacao','praca','parque','outro')),
	CONSTRAINT "institutions_estado_operacional_check" CHECK("__new_institutions"."estado_operacional" in ('ativa','inativa','em_manutencao','suspensa','fechada','interditada')),
	CONSTRAINT "institutions_capacidade_check" CHECK("__new_institutions"."capacidade_total" IS NULL OR "__new_institutions"."capacidade_total" > 0),
	CONSTRAINT "institutions_mantenedora_check" CHECK("__new_institutions"."mantenedora_company_id" IS NULL OR "__new_institutions"."mantenedora_organ_id" IS NULL)
);
--> statement-breakpoint
INSERT INTO `__new_institutions`("id", "campaign_id", "nome", "tipo", "unidade", "descricao", "endereco", "territory_id", "world_place_id", "mantenedora_nome", "mantenedora_company_id", "mantenedora_organ_id", "responsavel_nome", "responsavel_character_id", "capacidade_total", "acessibilidade", "horarios", "estado_operacional", "notas_mestre", "arquivado", "versao", "created_at", "updated_at") SELECT "id", "campaign_id", "nome", "tipo", "unidade", "descricao", "endereco", "territory_id", "world_place_id", "mantenedora_nome", "mantenedora_company_id", "mantenedora_organ_id", "responsavel_nome", "responsavel_character_id", "capacidade_total", "acessibilidade", "horarios", "estado_operacional", "notas_mestre", "arquivado", "versao", "created_at", "updated_at" FROM `institutions`;--> statement-breakpoint
DROP TABLE `institutions`;--> statement-breakpoint
ALTER TABLE `__new_institutions` RENAME TO `institutions`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `institutions_campaign_arquivado_nome_idx` ON `institutions` (`campaign_id`,`arquivado`,`nome`,`id`);--> statement-breakpoint
CREATE INDEX `institutions_campaign_tipo_idx` ON `institutions` (`campaign_id`,`tipo`);--> statement-breakpoint
CREATE INDEX `institutions_campaign_place_idx` ON `institutions` (`campaign_id`,`world_place_id`);--> statement-breakpoint
CREATE INDEX `institutions_campaign_territory_idx` ON `institutions` (`campaign_id`,`territory_id`);--> statement-breakpoint
CREATE TABLE `__new_institution_installations` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`institution_id` text NOT NULL,
	`nome` text NOT NULL,
	`tipo` text NOT NULL,
	`descricao` text,
	`world_place_id` text,
	`capacidade` integer,
	`acessibilidade` text,
	`horarios` text,
	`estado_operacional` text NOT NULL,
	`notas_mestre` text,
	`arquivado` integer DEFAULT false NOT NULL,
	`versao` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`institution_id`) REFERENCES `institutions`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "institution_installations_estado_operacional_check" CHECK("__new_institution_installations"."estado_operacional" in ('ativa','inativa','em_manutencao','suspensa','fechada','interditada')),
	CONSTRAINT "institution_installations_capacidade_check" CHECK("__new_institution_installations"."capacidade" IS NULL OR "__new_institution_installations"."capacidade" > 0)
);
--> statement-breakpoint
INSERT INTO `__new_institution_installations`("id", "campaign_id", "institution_id", "nome", "tipo", "descricao", "world_place_id", "capacidade", "acessibilidade", "horarios", "estado_operacional", "notas_mestre", "arquivado", "versao", "created_at", "updated_at") SELECT "id", "campaign_id", "institution_id", "nome", "tipo", "descricao", "world_place_id", "capacidade", "acessibilidade", "horarios", "estado_operacional", "notas_mestre", "arquivado", "versao", "created_at", "updated_at" FROM `institution_installations`;--> statement-breakpoint
DROP TABLE `institution_installations`;--> statement-breakpoint
ALTER TABLE `__new_institution_installations` RENAME TO `institution_installations`;--> statement-breakpoint
CREATE INDEX `institution_installations_campaign_inst_idx` ON `institution_installations` (`campaign_id`,`institution_id`,`arquivado`,`nome`,`id`);--> statement-breakpoint
CREATE INDEX `institution_installations_place_idx` ON `institution_installations` (`campaign_id`,`world_place_id`);