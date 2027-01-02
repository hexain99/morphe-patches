CREATE TABLE `chat` (
	`id` text PRIMARY KEY NOT NULL,
	`account` text NOT NULL,
	`kind` text NOT NULL,
	`work_id` text NOT NULL,
	`work` text NOT NULL,
	`title` text NOT NULL,
	`messaged_at` text NOT NULL,
	`read_at` text DEFAULT '' NOT NULL,
	`changed` text,
	`changes` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX `chat_account` ON `chat` (`account`);--> statement-breakpoint
CREATE TABLE `message` (
	`chat_id` text NOT NULL,
	`id` text NOT NULL,
	`role` text NOT NULL,
	`text` text NOT NULL,
	PRIMARY KEY(`chat_id`, `id`)
);
--> statement-breakpoint
CREATE INDEX `message_id` ON `message` (`id`);