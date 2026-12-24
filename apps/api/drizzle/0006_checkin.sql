ALTER TABLE "submissions" ADD COLUMN "checkin_code" text;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "checked_in_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "submissions_checkin_code_idx" ON "submissions" USING btree ("checkin_code");