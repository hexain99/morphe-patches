CREATE TABLE `correction` (
	`chat_id` text NOT NULL,
	`message_id` text NOT NULL,
	`original` text NOT NULL,
	`changes` text NOT NULL,
	PRIMARY KEY(`chat_id`, `message_id`)
);
