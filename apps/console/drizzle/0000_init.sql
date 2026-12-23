CREATE TYPE "public"."request_status" AS ENUM('drafting', 'questions', 'story_ready', 'approved', 'building', 'pr_open', 'escalated', 'rejected', 'failed');--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor" text NOT NULL,
	"action" text NOT NULL,
	"target" text,
	"detail" jsonb
);
--> statement-breakpoint
CREATE TABLE "kb_chunks" (
	"id" text PRIMARY KEY NOT NULL,
	"doc_id" text NOT NULL,
	"doc_title" text NOT NULL,
	"heading" text NOT NULL,
	"audience" text NOT NULL,
	"module" text NOT NULL,
	"path" text NOT NULL,
	"content" text NOT NULL,
	"embedding" real[],
	"indexed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"requester" text NOT NULL,
	"source" text DEFAULT 'console' NOT NULL,
	"text" text NOT NULL,
	"status" "request_status" DEFAULT 'drafting' NOT NULL,
	"story" jsonb,
	"questions" jsonb,
	"answers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"concerns" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"kb_context" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"story_key" text,
	"jira_url" text,
	"approved_by" text,
	"approved_at" timestamp with time zone,
	"plan_approved_by" text,
	"pr_url" text,
	"pr_branch" text,
	"story_cost_usd" double precision DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "run_events" (
	"id" serial PRIMARY KEY NOT NULL,
	"run_id" text NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"event" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" text PRIMARY KEY NOT NULL,
	"request_id" uuid,
	"kind" text NOT NULL,
	"mode" text NOT NULL,
	"work_item" jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"cost_usd" double precision DEFAULT 0 NOT NULL,
	"turns" integer DEFAULT 0 NOT NULL,
	"pr_url" text,
	"started_by" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "run_events" ADD CONSTRAINT "run_events_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_request_id_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "kb_chunks_audience_idx" ON "kb_chunks" USING btree ("audience");--> statement-breakpoint
CREATE INDEX "run_events_run_idx" ON "run_events" USING btree ("run_id","id");--> statement-breakpoint
CREATE INDEX "runs_request_idx" ON "runs" USING btree ("request_id");