CREATE TABLE `account_identity_links` (
  `id` text PRIMARY KEY NOT NULL,
  `user_a_id` text NOT NULL,
  `user_b_id` text NOT NULL,
  `invited_by_user_id` text NOT NULL,
  `recipient_user_id` text NOT NULL,
  `token_hash` text NOT NULL,
  `status` text DEFAULT 'pendente' NOT NULL,
  `expires_at` integer NOT NULL,
  `accepted_at` integer,
  `revoked_at` integer,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL,
  CONSTRAINT `account_identity_links_pair_check`
    CHECK("account_identity_links"."user_a_id" < "account_identity_links"."user_b_id"),
  CONSTRAINT `account_identity_links_participants_check`
    CHECK (
      ("account_identity_links"."invited_by_user_id" = "account_identity_links"."user_a_id" AND "account_identity_links"."recipient_user_id" = "account_identity_links"."user_b_id") OR ("account_identity_links"."invited_by_user_id" = "account_identity_links"."user_b_id" AND "account_identity_links"."recipient_user_id" = "account_identity_links"."user_a_id")
    ),
  CONSTRAINT `account_identity_links_status_check`
    CHECK("account_identity_links"."status" IN ('pendente', 'ativo', 'revogado')),
  FOREIGN KEY (`user_a_id`) REFERENCES `users`(`id`)
    ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`user_b_id`) REFERENCES `users`(`id`)
    ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`invited_by_user_id`) REFERENCES `users`(`id`)
    ON UPDATE no action ON DELETE cascade,
  FOREIGN KEY (`recipient_user_id`) REFERENCES `users`(`id`)
    ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_identity_links_token_idx`
  ON `account_identity_links` (`token_hash`);
--> statement-breakpoint
CREATE UNIQUE INDEX `account_identity_links_open_pair_idx`
  ON `account_identity_links` (`user_a_id`, `user_b_id`)
  WHERE status IN ('pendente', 'ativo');
--> statement-breakpoint
CREATE INDEX `account_identity_links_user_a_idx`
  ON `account_identity_links` (`user_a_id`, `status`);
--> statement-breakpoint
CREATE INDEX `account_identity_links_user_b_idx`
  ON `account_identity_links` (`user_b_id`, `status`);
