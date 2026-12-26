CREATE TABLE `dp_media_duration` (
	`folder` text NOT NULL,
	`name` text NOT NULL,
	`size` integer NOT NULL,
	`mtime_ms` real NOT NULL,
	`seconds` real NOT NULL,
	PRIMARY KEY(`folder`, `name`)
);
--> statement-breakpoint
ALTER TABLE `dp_watch_history` ADD `missing` integer DEFAULT false NOT NULL;