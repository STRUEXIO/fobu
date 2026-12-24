CREATE TABLE "form_daily" (
	"form_id" text NOT NULL,
	"day" text NOT NULL,
	"views" integer DEFAULT 0 NOT NULL,
	"starts" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "form_daily_form_id_day_pk" PRIMARY KEY("form_id","day")
);
--> statement-breakpoint
ALTER TABLE "forms" ADD COLUMN "access_password_hash" text;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "duration_ms" integer;--> statement-breakpoint
ALTER TABLE "form_daily" ADD CONSTRAINT "form_daily_form_id_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."forms"("id") ON DELETE cascade ON UPDATE no action;