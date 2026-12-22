PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_delivery` (
	`chat_id` text NOT NULL,
	`message_id` text NOT NULL,
	`addition` text DEFAULT '' NOT NULL,
	`reminders` text DEFAULT '[]' NOT NULL,
	`excluded` text DEFAULT '[]' NOT NULL,
	PRIMARY KEY(`chat_id`, `message_id`)
);
--> statement-breakpoint
INSERT INTO `__new_delivery`("chat_id", "message_id", "addition", "reminders", "excluded") SELECT "chat_id", "message_id", "addition", "reminders", "excluded" FROM `delivery`;--> statement-breakpoint
DROP TABLE `delivery`;--> statement-breakpoint
ALTER TABLE `__new_delivery` RENAME TO `delivery`;--> statement-breakpoint
PRAGMA foreign_keys=ON;