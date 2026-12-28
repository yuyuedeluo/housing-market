CREATE TABLE `events` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`task_id` text,
	`member_id` text NOT NULL,
	`channel` text NOT NULL,
	`actor` text NOT NULL,
	`title` text NOT NULL,
	`payload` text NOT NULL,
	`at` integer NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`task_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `quota_ledger` (
	`task_id` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`status` text NOT NULL,
	`at` integer NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`task_id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `members` (
	`id` text PRIMARY KEY NOT NULL,
	`alias` text NOT NULL,
	`plan` text NOT NULL,
	`preference` text NOT NULL,
	`status` text NOT NULL,
	`created` integer NOT NULL,
	FOREIGN KEY (`plan`) REFERENCES `plans`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `plans` (
	`code` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`quota` integer NOT NULL,
	`exportable` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `plan_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`target` text NOT NULL,
	`status` text NOT NULL,
	`at` integer NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`target`) REFERENCES `plans`(`code`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `tasks` (
	`task_id` text PRIMARY KEY NOT NULL,
	`trace_id` text NOT NULL,
	`member_id` text NOT NULL,
	`nonce` text NOT NULL,
	`question` text NOT NULL,
	`state` text NOT NULL,
	`area` text,
	`kind` text NOT NULL,
	`plan` text NOT NULL,
	`report` text,
	`created` integer NOT NULL,
	`changed` integer NOT NULL,
	`revision` integer NOT NULL,
	FOREIGN KEY (`member_id`) REFERENCES `members`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tasks_trace_id_unique` ON `tasks` (`trace_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `tasks_nonce_unique` ON `tasks` (`nonce`);--> statement-breakpoint
CREATE INDEX `by_member` ON `tasks` (`member_id`,`created`);