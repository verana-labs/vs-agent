CREATE TABLE `VsAgentIndexerCursor` (
	`id` text PRIMARY KEY NOT NULL,
	`block` text,
	`event_id` text,
	`checked_at` integer,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `VsAgentInstallation` (
	`id` text PRIMARY KEY NOT NULL,
	`tenancy` text NOT NULL,
	`key_custody` text NOT NULL,
	`key_reference` text,
	`wrapped_store_key` text,
	`marker_key_id` text,
	`marker_public_key` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `VsAgentRegistryEntry` (
	`id` text PRIMARY KEY NOT NULL,
	`scope` text NOT NULL,
	`kind` text NOT NULL,
	`key` text NOT NULL,
	`block` text NOT NULL,
	`block_time` integer,
	`data` text NOT NULL,
	`starts_at` integer,
	`ends_at` integer,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `vs_agent_registry_entry_scope_idx` ON `VsAgentRegistryEntry` (`scope`,`kind`);--> statement-breakpoint
CREATE INDEX `vs_agent_registry_entry_starts_idx` ON `VsAgentRegistryEntry` (`starts_at`);--> statement-breakpoint
CREATE INDEX `vs_agent_registry_entry_ends_idx` ON `VsAgentRegistryEntry` (`ends_at`);--> statement-breakpoint
CREATE TABLE `VsAgentTenant` (
	`context_correlation_id` text NOT NULL,
	`id` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`metadata` text,
	`custom_tags` text,
	`credo_tenant_id` text,
	`corporation_id` text NOT NULL,
	`condition` text NOT NULL,
	`failure` text,
	PRIMARY KEY(`context_correlation_id`, `id`),
	FOREIGN KEY (`context_correlation_id`) REFERENCES `Context`(`context_correlation_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `VsAgentTenantHost` (
	`context_correlation_id` text NOT NULL,
	`id` text NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`metadata` text,
	`custom_tags` text,
	`tenant_id` text NOT NULL,
	`role` text NOT NULL,
	`did` text,
	`name` text,
	`transition_until` integer,
	PRIMARY KEY(`context_correlation_id`, `id`),
	FOREIGN KEY (`context_correlation_id`) REFERENCES `Context`(`context_correlation_id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `vs_agent_tenant_host_tenant_idx` ON `VsAgentTenantHost` (`context_correlation_id`,`tenant_id`);