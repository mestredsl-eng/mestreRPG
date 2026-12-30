CREATE TABLE `__new_shop_orders` (
  `id` text PRIMARY KEY NOT NULL,
  `campaign_id` text NOT NULL,
  `shop_id` text NOT NULL,
  `request_id` text NOT NULL,
  `created_by` text,
  `actor_kind` text DEFAULT 'user' NOT NULL,
  `actor_id` text,
  `direction` text NOT NULL,
  `buyer_character_id` text,
  `buyer_company_id` text,
  `attendant_kind` text,
  `attendant_employment_id` text,
  `items` text NOT NULL,
  `total_cents` integer NOT NULL,
  `currency` text DEFAULT 'BRL' NOT NULL,
  `status` text DEFAULT 'concluido' NOT NULL,
  `money_transaction_ids` text DEFAULT '[]' NOT NULL,
  `data` text DEFAULT '{}' NOT NULL,
  `created_at` integer NOT NULL,
  CONSTRAINT `shop_order_buyer_xor`
    CHECK ((buyer_character_id IS NOT NULL) + (buyer_company_id IS NOT NULL) = 1),
  CONSTRAINT `shop_order_actor_kind_check`
    CHECK (actor_kind IN ('user', 'npc')),
  FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`shop_id`) REFERENCES `shops`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`buyer_character_id`) REFERENCES `characters`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`buyer_company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`attendant_employment_id`) REFERENCES `employments`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_shop_orders` (
  id, campaign_id, shop_id, request_id, created_by, actor_kind, actor_id,
  direction, buyer_character_id, buyer_company_id, attendant_kind,
  attendant_employment_id, items, total_cents, currency, status,
  money_transaction_ids, data, created_at
)
SELECT id, campaign_id, shop_id, request_id, created_by, 'user', created_by,
  direction, buyer_character_id, buyer_company_id, attendant_kind,
  attendant_employment_id, items, total_cents, currency, status,
  money_transaction_ids, data, created_at
FROM shop_orders;
--> statement-breakpoint
DROP TABLE `shop_orders`;
--> statement-breakpoint
ALTER TABLE `__new_shop_orders` RENAME TO `shop_orders`;
--> statement-breakpoint
CREATE UNIQUE INDEX `shop_order_request_idx`
  ON `shop_orders` (`campaign_id`, `created_by`, `direction`, `request_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `shop_order_actor_request_idx`
  ON `shop_orders` (`campaign_id`, `actor_kind`, `actor_id`, `direction`, `request_id`)
  WHERE `actor_id` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `shop_orders_shop_idx` ON `shop_orders` (`shop_id`);
--> statement-breakpoint
CREATE INDEX `shop_orders_buyer_idx` ON `shop_orders` (`buyer_character_id`);
--> statement-breakpoint
CREATE INDEX `shop_orders_buyer_company_idx` ON `shop_orders` (`buyer_company_id`);
--> statement-breakpoint
CREATE INDEX `shop_orders_character_created_idx`
  ON `shop_orders` (`campaign_id`, `buyer_character_id`, `created_at`, `id`);
--> statement-breakpoint
CREATE INDEX `shop_orders_character_direction_created_idx`
  ON `shop_orders` (`campaign_id`, `buyer_character_id`, `direction`, `created_at`, `id`);
