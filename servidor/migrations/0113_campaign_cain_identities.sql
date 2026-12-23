CREATE TABLE `campaign_cain_identities` (
  `campaign_id` text PRIMARY KEY NOT NULL,
  `character_id` text NOT NULL,
  `created_by` text NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`)
    ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`character_id`) REFERENCES `characters`(`id`)
    ON UPDATE no action ON DELETE restrict,
  FOREIGN KEY (`created_by`) REFERENCES `users`(`id`)
    ON UPDATE no action ON DELETE restrict
);
--> statement-breakpoint
CREATE UNIQUE INDEX `campaign_cain_identities_character_idx`
  ON `campaign_cain_identities` (`character_id`);
--> statement-breakpoint
CREATE INDEX `campaign_cain_identities_creator_idx`
  ON `campaign_cain_identities` (`created_by`);
