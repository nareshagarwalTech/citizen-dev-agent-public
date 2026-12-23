CREATE TABLE "chat_gaps" (
	"id" serial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"question" text NOT NULL,
	"question_key" text NOT NULL,
	"answer" text NOT NULL,
	"kind" text NOT NULL,
	"feature_request" text,
	"nearest" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"request_id" uuid,
	"dismissed_by" text,
	"closed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "chat_gaps_key_idx" ON "chat_gaps" USING btree ("question_key");--> statement-breakpoint
CREATE INDEX "chat_gaps_at_idx" ON "chat_gaps" USING btree ("at");