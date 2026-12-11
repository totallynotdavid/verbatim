CREATE TABLE `agenda_items` (
	`id` text PRIMARY KEY NOT NULL,
	`lesson_id` text NOT NULL,
	`author_id` text NOT NULL,
	`kind` text NOT NULL,
	`text` text NOT NULL,
	`body` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`lesson_id`) REFERENCES `lessons`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`author_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `agenda_items_lesson` ON `agenda_items` (`lesson_id`);--> statement-breakpoint
ALTER TABLE `annotations` ADD `correction` text;--> statement-breakpoint
ALTER TABLE `lessons` ADD `title` text;