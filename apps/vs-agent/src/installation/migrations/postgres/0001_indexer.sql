CREATE TABLE "VsAgentIndexerCursor" (
	"id" text PRIMARY KEY NOT NULL,
	"block" text,
	"event_id" text,
	"checked_at" timestamp (3) with time zone,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "VsAgentRegistryEntry" (
	"id" text PRIMARY KEY NOT NULL,
	"scope" text NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"block" text NOT NULL,
	"block_time" timestamp (3) with time zone,
	"data" jsonb NOT NULL,
	"starts_at" timestamp (3) with time zone,
	"ends_at" timestamp (3) with time zone,
	"updated_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "vs_agent_registry_entry_scope_idx" ON "VsAgentRegistryEntry" USING btree ("scope","kind");--> statement-breakpoint
CREATE INDEX "vs_agent_registry_entry_starts_idx" ON "VsAgentRegistryEntry" USING btree ("starts_at");--> statement-breakpoint
CREATE INDEX "vs_agent_registry_entry_ends_idx" ON "VsAgentRegistryEntry" USING btree ("ends_at");