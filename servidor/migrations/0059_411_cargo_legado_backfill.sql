-- 0059_411_cargo_legado_backfill — P2 (#411, bloqueio Dono 7261320660 /
-- reforço 7261497112 / prescrição TG 7261441091)
--
-- Backfill auditável de org_members.cargo = lower(trim(cargo)).
-- Motivo: o índice parcial org_member_cargo_ativo_idx é BINARY —
-- legados 'Prefeito'/'PREFEITO '/'prefeito' coexistem como cargos
-- semanticamente iguais ativos, e a sucessão canônica (cargo
-- trim+lowercase) devolveria cargo_sucessao_incompativel falso.
--
-- FAIL-CLOSED: antes de tocar em qualquer linha, detecta colisões por
-- (organ_id, cargo canônico) entre mandatos ATIVOS não-reservados
-- ('vice'/'substituto' podem repetir por desenho). Havendo colisão a
-- migration ABORTA listando os pares — nenhum mandato é exonerado,
-- mesclado ou normalizado por conta própria; o saneamento é explícito.
-- Sem colisão: cada correção gera 1 linha em audit_logs (actor NULL =
-- migração) com antes→depois — mesmo padrão da 0058.

CREATE TEMP TABLE `_cargo_colisoes_0059` (
	`organ_id` text NOT NULL,
	`cargo` text NOT NULL,
	`mandatos` integer NOT NULL,
	`membros` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `_cargo_colisoes_0059` (`organ_id`,`cargo`,`mandatos`,`membros`)
SELECT `organ_id`, lower(trim(`cargo`)), count(*), group_concat(`id`)
FROM `org_members`
WHERE `status` = 'ativo' AND lower(trim(`cargo`)) NOT IN ('vice','substituto')
GROUP BY `organ_id`, lower(trim(`cargo`))
HAVING count(*) > 1;
--> statement-breakpoint
-- Sentinela: só insere (e dispara o abort) se a tabela de colisões
-- não estiver vazia. A mensagem embute o diagnóstico organ=cargo×n.
CREATE TEMP TRIGGER `_cargo_colisao_abort_0059` BEFORE INSERT ON `_cargo_colisoes_0059`
BEGIN
	SELECT RAISE(ABORT, 'org_members_cargo_colisao_legado: ' || COALESCE((
		SELECT group_concat(`organ_id` || '=' || `cargo` || 'x' || `mandatos`, ' | ')
		FROM `_cargo_colisoes_0059`
	), ''));
END;
--> statement-breakpoint
INSERT INTO `_cargo_colisoes_0059` (`organ_id`,`cargo`,`mandatos`,`membros`)
SELECT '_abort_','_abort_',0,''
WHERE EXISTS (SELECT 1 FROM `_cargo_colisoes_0059`);
--> statement-breakpoint
DROP TRIGGER `_cargo_colisao_abort_0059`;
--> statement-breakpoint
DROP TABLE `_cargo_colisoes_0059`;
--> statement-breakpoint
-- Auditoria antes→depois (executada ANTES do UPDATE para capturar o
-- valor original). Cobre qualquer status — cargo é atributo do mandato,
-- não do estado.
INSERT INTO `audit_logs` (`id`,`actor_id`,`campaign_id`,`guild_id`,`action`,`detail`,`created_at`)
SELECT
	printf('%s-%s-%s-%s-%s', lower(hex(randomblob(4))), lower(hex(randomblob(2))), lower(hex(randomblob(2))), lower(hex(randomblob(2))), lower(hex(randomblob(6)))),
	NULL, om.`campaign_id`, NULL, 'org_members.backfill_cargo_canonico',
	json_object('membroId', om.`id`, 'organId', om.`organ_id`, 'antes', om.`cargo`, 'depois', lower(trim(om.`cargo`)), 'motivo', 'p2-cargo-canonico'),
	CAST(unixepoch('now','subsec')*1000 AS INTEGER)
FROM `org_members` om
WHERE om.`cargo` <> lower(trim(om.`cargo`));
--> statement-breakpoint
UPDATE `org_members`
SET `cargo` = lower(trim(`cargo`)),
	`updated_at` = CAST(unixepoch('now','subsec')*1000 AS INTEGER)
WHERE `cargo` <> lower(trim(`cargo`));
