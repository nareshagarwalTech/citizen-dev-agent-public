CREATE TABLE "llm_call_texts" (
	"call_id" integer PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"system" text NOT NULL,
	"input" text NOT NULL,
	"output" text NOT NULL,
	"chars" jsonb NOT NULL,
	"settings" jsonb NOT NULL,
	"retrieval" jsonb,
	"hidden" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "llm_call_texts" ADD CONSTRAINT "llm_call_texts_call_id_llm_calls_id_fk" FOREIGN KEY ("call_id") REFERENCES "public"."llm_calls"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "llm_call_texts_at_idx" ON "llm_call_texts" USING btree ("at");