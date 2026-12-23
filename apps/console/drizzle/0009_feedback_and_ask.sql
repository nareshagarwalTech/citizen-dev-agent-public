CREATE TABLE "ask_messages" (
	"id" serial PRIMARY KEY NOT NULL,
	"thread_id" uuid NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"trace" jsonb,
	"cost_usd" double precision DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ask_threads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"owner" text NOT NULL,
	"title" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"text" text NOT NULL,
	"page" text NOT NULL,
	"kind" text NOT NULL,
	"contact_email" text,
	"flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tags" jsonb,
	"group_id" uuid
);
--> statement-breakpoint
CREATE TABLE "feedback_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"title" text NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"request_id" uuid,
	"closed_by" text,
	"closed_note" text,
	"closed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "ask_messages" ADD CONSTRAINT "ask_messages_thread_id_ask_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."ask_threads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ask_messages_thread_idx" ON "ask_messages" USING btree ("thread_id","at");--> statement-breakpoint
CREATE INDEX "feedback_at_idx" ON "feedback" USING btree ("at");--> statement-breakpoint
CREATE INDEX "feedback_group_idx" ON "feedback" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "feedback_groups_status_idx" ON "feedback_groups" USING btree ("status","updated_at");