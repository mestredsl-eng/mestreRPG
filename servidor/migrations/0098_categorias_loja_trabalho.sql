-- Categorias próprias para os produtos anunciados nas lojas e para as vagas.
-- A categoria da loja/empresa continua representando o estabelecimento/setor.
ALTER TABLE `shop_offers` ADD `category` text;
--> statement-breakpoint
UPDATE `shop_offers`
SET `category` = (
  SELECT `item_templates`.`category`
  FROM `item_templates`
  WHERE `item_templates`.`id` = `shop_offers`.`item_template_id`
)
WHERE `category` IS NULL AND `item_template_id` IS NOT NULL;
--> statement-breakpoint
ALTER TABLE `job_openings` ADD `category` text;
