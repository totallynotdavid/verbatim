CREATE TABLE `practice_takes` (
	`id` text PRIMARY KEY NOT NULL,
	`agenda_item_id` text NOT NULL,
	`expected_text` text,
	`audio_key` text NOT NULL,
	`audio_type` text NOT NULL,
	`recorded_by` text NOT NULL,
	`duration_ms` integer NOT NULL,
	`created_at` integer NOT NULL,
	`score_status` text,
	`score` real,
	`transcript` text,
	`words` text,
	`error` text,
	`scored_at` integer,
	FOREIGN KEY (`agenda_item_id`) REFERENCES `agenda_items`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`recorded_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `practice_takes_item` ON `practice_takes` (`agenda_item_id`);