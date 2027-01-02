CREATE TABLE `public_organ_companies` (
  `id` text PRIMARY KEY NOT NULL,
  `campaign_id` text NOT NULL,
  `organ_id` text NOT NULL,
  `company_id` text NOT NULL,
  `created_by` text,
  `created_at` integer NOT NULL,
  FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`)
    ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`organ_id`) REFERENCES `public_organs`(`id`)
    ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`)
    ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`created_by`) REFERENCES `users`(`id`)
    ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `public_organ_companies_organ_unique`
  ON `public_organ_companies` (`organ_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `public_organ_companies_company_unique`
  ON `public_organ_companies` (`company_id`);
--> statement-breakpoint
CREATE INDEX `public_organ_companies_campaign_idx`
  ON `public_organ_companies` (`campaign_id`, `created_at`, `id`);
--> statement-breakpoint
CREATE TRIGGER `public_organ_companies_campaign_guard_insert`
BEFORE INSERT ON `public_organ_companies`
WHEN EXISTS (
  SELECT 1 FROM `campaigns` p WHERE p.`id` = NEW.`campaign_id`
)
AND EXISTS (
  SELECT 1 FROM `public_organs` o WHERE o.`id` = NEW.`organ_id`
)
AND EXISTS (
  SELECT 1 FROM `companies` c WHERE c.`id` = NEW.`company_id`
)
AND NOT EXISTS (
  SELECT 1
  FROM `public_organs` o
  INNER JOIN `companies` c ON c.`id` = NEW.`company_id`
  WHERE o.`id` = NEW.`organ_id`
    AND o.`campaign_id` = NEW.`campaign_id`
    AND c.`campaign_id` = NEW.`campaign_id`
)
BEGIN
  SELECT RAISE(ABORT, 'public_organ_companies_campaign_mismatch');
END;
--> statement-breakpoint
CREATE TRIGGER `public_organ_companies_campaign_guard_update`
BEFORE UPDATE OF `campaign_id`, `organ_id`, `company_id` ON `public_organ_companies`
WHEN EXISTS (
  SELECT 1 FROM `campaigns` p WHERE p.`id` = NEW.`campaign_id`
)
AND EXISTS (
  SELECT 1 FROM `public_organs` o WHERE o.`id` = NEW.`organ_id`
)
AND EXISTS (
  SELECT 1 FROM `companies` c WHERE c.`id` = NEW.`company_id`
)
AND NOT EXISTS (
  SELECT 1
  FROM `public_organs` o
  INNER JOIN `companies` c ON c.`id` = NEW.`company_id`
  WHERE o.`id` = NEW.`organ_id`
    AND o.`campaign_id` = NEW.`campaign_id`
    AND c.`campaign_id` = NEW.`campaign_id`
)
BEGIN
  SELECT RAISE(ABORT, 'public_organ_companies_campaign_mismatch');
END;
