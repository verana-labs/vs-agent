CREATE TABLE "VsAgentInstallation" (
	"id" text PRIMARY KEY NOT NULL,
	"tenancy" text NOT NULL,
	"key_custody" text NOT NULL,
	"key_reference" text,
	"wrapped_store_key" text,
	"marker_key_id" text,
	"marker_public_key" text,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "VsAgentTenant" (
	"context_correlation_id" text NOT NULL,
	"id" text NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	"metadata" jsonb,
	"custom_tags" jsonb,
	"credo_tenant_id" text,
	"corporation_id" text NOT NULL,
	"condition" text NOT NULL,
	"failure" jsonb,
	CONSTRAINT "vs_agent_tenant_pk" PRIMARY KEY("context_correlation_id","id")
);
--> statement-breakpoint
CREATE TABLE "VsAgentTenantHost" (
	"context_correlation_id" text NOT NULL,
	"id" text NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL,
	"updated_at" timestamp (3) with time zone NOT NULL,
	"metadata" jsonb,
	"custom_tags" jsonb,
	"tenant_id" text NOT NULL,
	"role" text NOT NULL,
	"did" text,
	"name" text,
	"transition_until" timestamp (3) with time zone,
	CONSTRAINT "vs_agent_tenant_host_pk" PRIMARY KEY("context_correlation_id","id")
);
--> statement-breakpoint
ALTER TABLE "VsAgentTenant" ADD CONSTRAINT "vs_agent_tenant_fk_context" FOREIGN KEY ("context_correlation_id") REFERENCES "public"."Context"("context_correlation_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "VsAgentTenantHost" ADD CONSTRAINT "vs_agent_tenant_host_fk_context" FOREIGN KEY ("context_correlation_id") REFERENCES "public"."Context"("context_correlation_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vs_agent_tenant_host_tenant_idx" ON "VsAgentTenantHost" USING btree ("context_correlation_id","tenant_id");