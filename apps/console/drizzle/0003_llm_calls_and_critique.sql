CREATE TABLE "llm_calls" (
	"id" serial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"agent" text NOT NULL,
	"model" text NOT NULL,
	"input_tokens" integer NOT NULL,
	"output_tokens" integer NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"ms" integer NOT NULL,
	"cost_usd" double precision NOT NULL,
	"outcome" text DEFAULT 'ok' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "critique" jsonb;--> statement-breakpoint
CREATE INDEX "llm_calls_at_idx" ON "llm_calls" USING btree ("at");