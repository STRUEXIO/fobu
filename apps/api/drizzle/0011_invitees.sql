CREATE TABLE "invitees" (
	"id" text PRIMARY KEY NOT NULL,
	"form_id" text NOT NULL,
	"email" text NOT NULL,
	"name" text,
	"token" text NOT NULL,
	"sent_at" timestamp with time zone,
	"opened_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"submission_id" text,
	"reminded_at" timestamp with time zone,
	"reminders" integer DEFAULT 0 NOT NULL,
	"opted_out" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "invitees" ADD CONSTRAINT "invitees_form_id_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitees" ADD CONSTRAINT "invitees_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invitees_token_idx" ON "invitees" USING btree ("token");--> statement-breakpoint
CREATE UNIQUE INDEX "invitees_form_email_idx" ON "invitees" USING btree ("form_id","email");