-- 0058_411_org_membership_titularidade — P1-1 (#411, adjudicação TG 7260852877)
--
-- Backfill de titularidade em org_members (correção de dados, sem DDL):
--  * ocupante NÃO-NPC (characters.is_npc = 0): membership_id := characters.membership_id
--    quando diverge ou é NULL — o vínculo público passa a apontar para a
--    conta real dona da ficha; podeVerHistoricoDoOrgao fica correto por
--    construção. Fail-closed: characters.membership_id é NOT NULL, mas a
--    guarda IS NOT NULL impede inventar vínculo — linha intocada fica
--    registrada em audit_logs para revisão do Mestre.
--  * ocupante NPC (is_npc = 1): membership_id := NULL — NPC não tem conta;
--    o vínculo orgânico é characterId.
-- Cada correção gera 1 linha em audit_logs (actor NULL = migração) com
-- antes→depois — relatório de divergências exigido pelo contrato.
INSERT INTO `audit_logs` (`id`,`actor_id`,`campaign_id`,`guild_id`,`action`,`detail`,`created_at`)
SELECT
	printf('%s-%s-%s-%s-%s', lower(hex(randomblob(4))), lower(hex(randomblob(2))), lower(hex(randomblob(2))), lower(hex(randomblob(2))), lower(hex(randomblob(6)))),
	NULL, om.`campaign_id`, NULL, 'org_members.backfill_titularidade',
	json_object('membroId', om.`id`, 'characterId', om.`character_id`, 'antes', om.`membership_id`, 'depois', c.`membership_id`, 'motivo', 'p1-1-titularidade'),
	CAST(unixepoch('now','subsec')*1000 AS INTEGER)
FROM `org_members` om JOIN `characters` c ON c.`id` = om.`character_id`
WHERE c.`is_npc` = 0 AND c.`membership_id` IS NOT NULL
	AND (om.`membership_id` IS NULL OR om.`membership_id` <> c.`membership_id`);
--> statement-breakpoint
INSERT INTO `audit_logs` (`id`,`actor_id`,`campaign_id`,`guild_id`,`action`,`detail`,`created_at`)
SELECT
	printf('%s-%s-%s-%s-%s', lower(hex(randomblob(4))), lower(hex(randomblob(2))), lower(hex(randomblob(2))), lower(hex(randomblob(2))), lower(hex(randomblob(6)))),
	NULL, om.`campaign_id`, NULL, 'org_members.backfill_titularidade',
	json_object('membroId', om.`id`, 'characterId', om.`character_id`, 'antes', om.`membership_id`, 'depois', NULL, 'motivo', 'p1-1-titularidade-npc'),
	CAST(unixepoch('now','subsec')*1000 AS INTEGER)
FROM `org_members` om JOIN `characters` c ON c.`id` = om.`character_id`
WHERE c.`is_npc` = 1 AND om.`membership_id` IS NOT NULL;
--> statement-breakpoint
UPDATE `org_members`
SET `membership_id` = (SELECT c.`membership_id` FROM `characters` c WHERE c.`id` = `org_members`.`character_id`),
	`updated_at` = CAST(unixepoch('now','subsec')*1000 AS INTEGER)
WHERE EXISTS (
	SELECT 1 FROM `characters` c
	WHERE c.`id` = `org_members`.`character_id` AND c.`is_npc` = 0 AND c.`membership_id` IS NOT NULL
		AND (`org_members`.`membership_id` IS NULL OR `org_members`.`membership_id` <> c.`membership_id`)
);
--> statement-breakpoint
UPDATE `org_members`
SET `membership_id` = NULL,
	`updated_at` = CAST(unixepoch('now','subsec')*1000 AS INTEGER)
WHERE EXISTS (
	SELECT 1 FROM `characters` c
	WHERE c.`id` = `org_members`.`character_id` AND c.`is_npc` = 1 AND `org_members`.`membership_id` IS NOT NULL
);
