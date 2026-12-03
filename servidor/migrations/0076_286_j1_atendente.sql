ALTER TABLE `shop_orders` ADD `attendant_kind` text;--> statement-breakpoint
ALTER TABLE `shop_orders` ADD `attendant_employment_id` text REFERENCES employments(id) ON DELETE SET NULL;