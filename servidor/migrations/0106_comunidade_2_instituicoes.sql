-- COMUNIDADE-2 (v1.1.4, contrato COMUNIDADE-1 #623): instituições e instalações.
-- Cadastro operacional do Mestre; referências a lugares/territórios/empresas/
-- órgãos/personagens são fracas (validadas NaTx). Nunca cria world_places nem
-- coordenadas; nenhum default de capacidade/acessibilidade/horários é inventado.
CREATE TABLE `institutions` (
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
	CONSTRAINT "institutions_tipo_check" CHECK(`institutions`.`tipo` in ('escola','universidade','biblioteca','centro_cultural','museu','cinema','teatro','casa_espetaculo','estadio','academia','clube','associacao','praca','parque','outro')),
	CONSTRAINT "institutions_estado_operacional_check" CHECK(`institutions`.`estado_operacional` in ('ativa','inativa','em_manutencao','suspensa','fechada','interditada')),
	CONSTRAINT "institutions_capacidade_check" CHECK(`institutions`.`capacidade_total` IS NULL OR `institutions`.`capacidade_total` > 0),
	CONSTRAINT "institutions_mantenedora_check" CHECK(`institutions`.`mantenedora_company_id` IS NULL OR `institutions`.`mantenedora_organ_id` IS NULL),
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `institutions_campaign_arquivado_nome_idx` ON `institutions` (`campaign_id`,`arquivado`,`nome`,`id`);
--> statement-breakpoint
CREATE INDEX `institutions_campaign_tipo_idx` ON `institutions` (`campaign_id`,`tipo`);
--> statement-breakpoint
CREATE INDEX `institutions_campaign_place_idx` ON `institutions` (`campaign_id`,`world_place_id`);
--> statement-breakpoint
CREATE INDEX `institutions_campaign_territory_idx` ON `institutions` (`campaign_id`,`territory_id`);
--> statement-breakpoint
CREATE TABLE `institution_installations` (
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
	CONSTRAINT "institution_installations_estado_operacional_check" CHECK(`institution_installations`.`estado_operacional` in ('ativa','inativa','em_manutencao','suspensa','fechada','interditada')),
	CONSTRAINT "institution_installations_capacidade_check" CHECK(`institution_installations`.`capacidade` IS NULL OR `institution_installations`.`capacidade` > 0),
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`institution_id`) REFERENCES `institutions`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `institution_installations_campaign_inst_idx` ON `institution_installations` (`campaign_id`,`institution_id`,`arquivado`,`nome`,`id`);
--> statement-breakpoint
CREATE INDEX `institution_installations_place_idx` ON `institution_installations` (`campaign_id`,`world_place_id`);
--> statement-breakpoint
CREATE TABLE `institution_requests` (
	`campaign_id` text NOT NULL,
	`request_id` text NOT NULL,
	`institution_id` text NOT NULL,
	`installation_id` text,
	`op` text NOT NULL,
	`payload_hash` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`campaign_id`, `request_id`),
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `institution_requests_campaign_inst_idx` ON `institution_requests` (`campaign_id`,`institution_id`);
