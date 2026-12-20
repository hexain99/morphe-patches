CREATE TABLE `shared_vector` (
	`space` text NOT NULL,
	`digest` text NOT NULL,
	`data` text NOT NULL,
	PRIMARY KEY(`space`, `digest`)
);
--> statement-breakpoint
CREATE TABLE `vector_ref` (
	`space` text NOT NULL,
	`rev` integer NOT NULL,
	`digest` text NOT NULL,
	PRIMARY KEY(`space`, `rev`),
	FOREIGN KEY (`rev`) REFERENCES `revision`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`space`,`digest`) REFERENCES `shared_vector`(`space`,`digest`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `vector_ref_vector` ON `vector_ref` (`space`,`digest`);--> statement-breakpoint
INSERT INTO `shared_vector` (`space`, `digest`, `data`) SELECT `space`, 'rev:' || `rev`, `data` FROM `vector_cache`;
--> statement-breakpoint
INSERT INTO `vector_ref` (`space`, `rev`, `digest`) SELECT `space`, `rev`, 'rev:' || `rev` FROM `vector_cache`;
--> statement-breakpoint
DROP TABLE `vector_cache`;
