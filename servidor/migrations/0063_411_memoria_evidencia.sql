-- 0063_411_memoria_evidencia — evidência de memória NPC declarada
-- (contrato TG 7271524221 §B; #411). Nullable: legado NULL de propósito —
-- evento sem evidência persistida nunca gera memória no backfill.

ALTER TABLE `civil_registry_events` ADD `memoria_evidencia` text;