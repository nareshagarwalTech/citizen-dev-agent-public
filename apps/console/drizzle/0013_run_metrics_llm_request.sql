ALTER TABLE "llm_calls" ADD COLUMN "request_id" uuid;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "metrics" jsonb;--> statement-breakpoint
CREATE INDEX "llm_calls_request_idx" ON "llm_calls" USING btree ("request_id");