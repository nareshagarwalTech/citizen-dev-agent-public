ALTER TABLE "requests" ADD COLUMN "split_from" uuid;--> statement-breakpoint
ALTER TABLE "requests" ADD COLUMN "split_part" jsonb;