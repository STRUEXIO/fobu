CREATE TABLE "integration_links" (
	"integration_id" text NOT NULL,
	"submission_id" text NOT NULL,
	"state" text NOT NULL,
	"revision" integer DEFAULT -1 NOT NULL,
	"target_ref" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "integration_links_integration_id_submission_id_pk" PRIMARY KEY("integration_id","submission_id")
);
--> statement-breakpoint
ALTER TABLE "integration_links" ADD CONSTRAINT "integration_links_integration_id_integrations_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."integrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "integration_links" ADD CONSTRAINT "integration_links_submission_id_submissions_id_fk" FOREIGN KEY ("submission_id") REFERENCES "public"."submissions"("id") ON DELETE cascade ON UPDATE no action;