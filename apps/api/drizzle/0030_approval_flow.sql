ALTER TABLE "approvals" ADD COLUMN "flow" jsonb;--> statement-breakpoint
-- Laufende Vorgänge behalten den Ablauf, der bisher galt.
UPDATE "approvals" SET "flow" = jsonb_build_object('steps', COALESCE(f."approval"->'steps', '[]'::jsonb)) FROM "forms" f WHERE f."id" = "approvals"."form_id" AND "approvals"."flow" IS NULL;
