CREATE TABLE "poll_decisions" (
	"id" text PRIMARY KEY NOT NULL,
	"form_id" text NOT NULL,
	"field_id" text NOT NULL,
	"option_id" text NOT NULL,
	"message" text,
	"decided_by" text,
	"notified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "poll_decisions" ADD CONSTRAINT "poll_decisions_form_id_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "poll_decisions" ADD CONSTRAINT "poll_decisions_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "poll_decisions_form_field_idx" ON "poll_decisions" USING btree ("form_id","field_id");