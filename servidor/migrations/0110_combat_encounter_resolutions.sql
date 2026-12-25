CREATE TABLE `combat_encounter_resolutions` (
  `encounter_id` text NOT NULL,
  `sequence` integer NOT NULL,
  `request_id` text,
  `payload_hash` text,
  `payload` text NOT NULL,
  `created_at` integer NOT NULL,
  CONSTRAINT `combat_encounter_resolutions_encounter_id_sequence_pk`
    PRIMARY KEY(`encounter_id`, `sequence`),
  FOREIGN KEY (`encounter_id`) REFERENCES `combat_encounters`(`id`)
    ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `combat_encounter_resolutions_encounter_sequence_idx`
  ON `combat_encounter_resolutions` (`encounter_id`, `sequence`);
--> statement-breakpoint
CREATE UNIQUE INDEX `combat_encounter_resolutions_encounter_request_uq`
  ON `combat_encounter_resolutions` (`encounter_id`, `request_id`);
