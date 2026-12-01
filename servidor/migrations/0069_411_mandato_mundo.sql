-- #411 F5b-B (Issue #411, adendo TG relógio 7298478019 + contrato
-- δ1 7299132230 + matriz FILHO §6 teste-411-f5bb-mandato-filho.mjs).
-- org_members ganha o recorte temporal no relógio de MUNDO: par
-- (mandato_inicio/fim_mundo_ms) em ms inteiros de mundo — NULL/NULL =
-- sem mandato temporal (vigente, não-regressão). Aditiva; colunas
-- inicio/fim wall-clock seguem metadados de auditoria apenas.
ALTER TABLE `org_members` ADD `mandato_inicio_mundo_ms` integer;--> statement-breakpoint
ALTER TABLE `org_members` ADD `mandato_fim_mundo_ms` integer;