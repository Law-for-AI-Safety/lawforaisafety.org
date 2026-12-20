ALTER TYPE "public"."admin_audit_action" ADD VALUE 'funding_document_upload';--> statement-breakpoint
ALTER TYPE "public"."admin_audit_action" ADD VALUE 'funding_document_replace';--> statement-breakpoint
ALTER TYPE "public"."admin_audit_action" ADD VALUE 'funding_document_delete';--> statement-breakpoint
CREATE TABLE "funding_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"html" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
