CREATE TABLE `combat_encounter_effect_events` (
  `encounter_id` text NOT NULL,
  `sequence` integer NOT NULL,
  `request_id` text NOT NULL,
  `payload_hash` text NOT NULL,
  `payload` text NOT NULL,
  `created_at` integer NOT NULL,
  PRIMARY KEY(`encounter_id`, `sequence`),
  FOREIGN KEY (`encounter_id`) REFERENCES `combat_encounters`(`id`)
    ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `combat_encounter_effect_events_encounter_sequence_idx`
  ON `combat_encounter_effect_events` (`encounter_id`, `sequence`);
--> statement-breakpoint
CREATE UNIQUE INDEX `combat_encounter_effect_events_encounter_request_uq`
  ON `combat_encounter_effect_events` (`encounter_id`, `request_id`);
