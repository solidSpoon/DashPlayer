PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_dp_sentence_translates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`sentence` text NOT NULL,
	`translate` text,
	`mode` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
INSERT INTO `__new_dp_sentence_translates`("id", "sentence", "translate", "mode", "created_at", "updated_at") SELECT "id", "sentence", "translate", "mode", "created_at", "updated_at" FROM `dp_sentence_translates`;--> statement-breakpoint
DROP TABLE `dp_sentence_translates`;--> statement-breakpoint
ALTER TABLE `__new_dp_sentence_translates` RENAME TO `dp_sentence_translates`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `dp_sentence_translates_sentence_mode_unique` ON `dp_sentence_translates` (`sentence`,`mode`);