ALTER TABLE "submissions" ADD COLUMN "status" text DEFAULT 'confirmed' NOT NULL;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "manage_token_hash" text;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "submissions_manage_idx" ON "submissions" USING btree ("manage_token_hash");