CREATE TABLE "resumes" (
	"id" text PRIMARY KEY NOT NULL,
	"form_id" text NOT NULL,
	"token_hash" text NOT NULL,
	"answers" jsonb NOT NULL,
	"other" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"hidden" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"position" text,
	"email" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "submission_edits" ADD COLUMN "source" text DEFAULT 'team' NOT NULL;--> statement-breakpoint
ALTER TABLE "submissions" ADD COLUMN "revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "resumes" ADD CONSTRAINT "resumes_form_id_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "resumes_token_idx" ON "resumes" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "resumes_form_idx" ON "resumes" USING btree ("form_id");--> statement-breakpoint
CREATE INDEX "resumes_expires_idx" ON "resumes" USING btree ("expires_at");