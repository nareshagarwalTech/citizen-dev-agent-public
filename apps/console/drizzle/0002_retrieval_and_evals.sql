CREATE TABLE "eval_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"suite" text NOT NULL,
	"started_by" text NOT NULL,
	"config" jsonb NOT NULL,
	"summary" jsonb NOT NULL,
	"results" jsonb NOT NULL,
	"cost_usd" double precision DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "retrieval" jsonb;--> statement-breakpoint
CREATE INDEX "eval_runs_suite_idx" ON "eval_runs" USING btree ("suite","at");