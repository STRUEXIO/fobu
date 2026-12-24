ALTER TABLE "forms" ADD COLUMN "custom_domain" text;--> statement-breakpoint
CREATE UNIQUE INDEX "forms_custom_domain_idx" ON "forms" USING btree ("custom_domain");