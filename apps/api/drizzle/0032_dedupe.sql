ALTER TABLE "submissions" ADD COLUMN "dedupe_key" text;--> statement-breakpoint
CREATE INDEX "submissions_form_status_idx" ON "submissions" USING btree ("form_id","status") WHERE not "submissions"."is_test";--> statement-breakpoint
CREATE INDEX "submissions_dedupe_idx" ON "submissions" USING btree ("form_id","dedupe_key") WHERE "submissions"."dedupe_key" is not null;--> statement-breakpoint
UPDATE "submissions" s SET "dedupe_key" = u.fid || ':' || lower(trim(s."answers" ->> u.fid))
FROM (
  SELECT f."id" AS form_id, v."definition" -> 'settings' ->> 'uniqueFieldId' AS fid
  FROM "forms" f JOIN "form_versions" v ON v."id" = f."published_version_id"
  WHERE v."definition" -> 'settings' ->> 'uniqueFieldId' IS NOT NULL
) u
WHERE s."form_id" = u.form_id AND jsonb_typeof(s."answers" -> u.fid) = 'string' AND trim(s."answers" ->> u.fid) <> '';
