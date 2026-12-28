CREATE TABLE `write_guard` (
	`key` integer PRIMARY KEY NOT NULL,
	`ok` integer NOT NULL,
	CONSTRAINT "precondition" CHECK("write_guard"."ok"=1)
);
--> statement-breakpoint
CREATE TABLE `staff_sessions` (
	`token` text PRIMARY KEY NOT NULL,
	`expires` integer NOT NULL
);
