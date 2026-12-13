CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE TYPE "public"."activity_actor" AS ENUM('system', 'user', 'llm');--> statement-breakpoint
CREATE TYPE "public"."company_source" AS ENUM('places', 'search', 'manual');--> statement-breakpoint
CREATE TYPE "public"."consent_basis" AS ENUM('legitimate_interest', 'consent');--> statement-breakpoint
CREATE TYPE "public"."contact_status" AS ENUM('active', 'bounced', 'unsubscribed', 'do_not_contact');--> statement-breakpoint
CREATE TYPE "public"."country_tier" AS ENUM('primary', 'secondary', 'restricted');--> statement-breakpoint
CREATE TYPE "public"."draft_kind" AS ENUM('first_touch', 'follow_up', 'reply');--> statement-breakpoint
CREATE TYPE "public"."draft_status" AS ENUM('pending_approval', 'approved', 'rejected', 'sent');--> statement-breakpoint
CREATE TYPE "public"."export_format" AS ENUM('csv', 'xlsx', 'pdf', 'html', 'json', 'crm_preset', 'gsheets');--> statement-breakpoint
CREATE TYPE "public"."field_source" AS ENUM('website', 'manual', 'places');--> statement-breakpoint
CREATE TYPE "public"."lead_stage" AS ENUM('new', 'qualified', 'approved_to_contact', 'contacted', 'replied', 'meeting_booked', 'proposal_sent', 'won', 'lost', 'disqualified');--> statement-breakpoint
CREATE TYPE "public"."message_direction" AS ENUM('out', 'in');--> statement-breakpoint
CREATE TYPE "public"."need_service" AS ENUM('website', 'website_redesign', 'automation', 'agentic_workflow', 'ai_assistant', 'custom_software', 'ecommerce', 'booking', 'seo_local');--> statement-breakpoint
CREATE TYPE "public"."need_source" AS ENUM('rule', 'llm');--> statement-breakpoint
CREATE TYPE "public"."phone_outreach" AS ENUM('none', 'manual_only');--> statement-breakpoint
CREATE TYPE "public"."suppression_reason" AS ENUM('unsubscribed', 'bounced', 'complaint', 'manual', 'legal_request');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('admin', 'reviewer', 'sales', 'viewer');--> statement-breakpoint
CREATE TABLE "activity" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"actor" "activity_actor" NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "api_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"endpoint" text NOT NULL,
	"units" integer DEFAULT 1 NOT NULL,
	"cost_usd" double precision DEFAULT 0 NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"url" text NOT NULL,
	"lighthouse" jsonb,
	"https" boolean,
	"mobile_ok" boolean,
	"tech" jsonb,
	"widgets" jsonb,
	"emails_found" text[] DEFAULT '{}'::text[] NOT NULL,
	"screenshot_key" text,
	"raw" jsonb
);
--> statement-breakpoint
CREATE TABLE "campaign" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"country" char(2) NOT NULL,
	"industries" text[] DEFAULT '{}'::text[] NOT NULL,
	"place_types" text[] DEFAULT '{}'::text[] NOT NULL,
	"locations" jsonb,
	"radius_m" integer,
	"services_focus" text[] DEFAULT '{}'::text[] NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"daily_send_cap" integer,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "company" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"place_id" text,
	"name" text NOT NULL,
	"domain" text,
	"phone_e164" text,
	"address_text" text,
	"name_source" "field_source" NOT NULL,
	"phone_source" "field_source",
	"address_source" "field_source",
	"category" text,
	"country" char(2) NOT NULL,
	"region" text,
	"timezone" text,
	"currency" char(3),
	"site_language" text,
	"website_url" text,
	"has_website" boolean DEFAULT false NOT NULL,
	"source" "company_source" NOT NULL,
	"city_tier" smallint,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_refreshed_at" timestamp with time zone,
	CONSTRAINT "company_place_id_unique" UNIQUE("place_id")
);
--> statement-breakpoint
CREATE TABLE "contact" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"email" text NOT NULL,
	"email_source_url" text,
	"role_address" boolean DEFAULT false NOT NULL,
	"name" text,
	"title" text,
	"consent_basis" "consent_basis" NOT NULL,
	"status" "contact_status" DEFAULT 'active' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "country_policy" (
	"country" char(2) PRIMARY KEY NOT NULL,
	"tier" "country_tier" NOT NULL,
	"email_allowed" boolean DEFAULT false NOT NULL,
	"requires_consent" boolean DEFAULT true NOT NULL,
	"allow_sole_traders" boolean DEFAULT false NOT NULL,
	"phone_outreach" "phone_outreach" DEFAULT 'none' NOT NULL,
	"footer_template_key" text,
	"privacy_notice_url" text,
	"legal_basis_note" text,
	"send_days" integer[] DEFAULT '{}'::int[] NOT NULL,
	"send_window_local" text,
	"daily_cap" integer,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "draft" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"kind" "draft_kind" NOT NULL,
	"language" text DEFAULT 'en' NOT NULL,
	"source_draft_id" uuid,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"model" text,
	"provider" text,
	"prompt_version" text,
	"status" "draft_status" DEFAULT 'pending_approval' NOT NULL,
	"reviewer_user_id" uuid,
	"review_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"approved_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "export_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid,
	"format" "export_format" NOT NULL,
	"page" text,
	"filters" jsonb,
	"columns" text[] DEFAULT '{}'::text[] NOT NULL,
	"row_count" integer NOT NULL,
	"file_name" text,
	"encrypted" boolean DEFAULT false NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lead" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"campaign_id" uuid,
	"stage" "lead_stage" DEFAULT 'new' NOT NULL,
	"owner_user_id" uuid,
	"fit_score" integer,
	"engagement_score" integer,
	"conversion_score" integer,
	"grade" char(1),
	"score_explanation" jsonb,
	"next_action_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "message" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"contact_id" uuid,
	"direction" "message_direction" NOT NULL,
	"provider_msg_id" text,
	"thread_id" text,
	"subject" text,
	"body_text" text,
	"language" text DEFAULT 'en' NOT NULL,
	"detected_language" text,
	"translation_en" text,
	"prompt_version" text,
	"sent_at" timestamp with time zone,
	"received_at" timestamp with time zone,
	"classification" jsonb
);
--> statement-breakpoint
CREATE TABLE "need_signal" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"service" "need_service" NOT NULL,
	"evidence" text NOT NULL,
	"confidence" real NOT NULL,
	"source" "need_source" NOT NULL
);
--> statement-breakpoint
CREATE TABLE "score_event" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"fit" integer,
	"engagement" integer,
	"conversion" integer,
	"grade" char(1),
	"reasons" jsonb,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "suppression" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text,
	"domain" text,
	"reason" "suppression_reason" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "suppression_email_or_domain" CHECK ("suppression"."email" IS NOT NULL OR "suppression"."domain" IS NOT NULL),
	CONSTRAINT "suppression_email_lower" CHECK ("suppression"."email" = lower("suppression"."email")),
	CONSTRAINT "suppression_domain_lower" CHECK ("suppression"."domain" = lower("suppression"."domain"))
);
--> statement-breakpoint
CREATE TABLE "app_user" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"role" "user_role" NOT NULL,
	CONSTRAINT "app_user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "activity" ADD CONSTRAINT "activity_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit" ADD CONSTRAINT "audit_company_id_company_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "campaign" ADD CONSTRAINT "campaign_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contact" ADD CONSTRAINT "contact_company_id_company_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "country_policy" ADD CONSTRAINT "country_policy_reviewed_by_app_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft" ADD CONSTRAINT "draft_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft" ADD CONSTRAINT "draft_source_draft_id_draft_id_fk" FOREIGN KEY ("source_draft_id") REFERENCES "public"."draft"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft" ADD CONSTRAINT "draft_reviewer_user_id_app_user_id_fk" FOREIGN KEY ("reviewer_user_id") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "export_log" ADD CONSTRAINT "export_log_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_company_id_company_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."company"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_campaign_id_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaign"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_owner_user_id_app_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_contact_id_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contact"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "need_signal" ADD CONSTRAINT "need_signal_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "score_event" ADD CONSTRAINT "score_event_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_lead_id_idx" ON "activity" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "audit_company_id_idx" ON "audit" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "company_name_trgm_idx" ON "company" USING gin ("name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "contact_company_id_idx" ON "contact" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "draft_lead_id_idx" ON "draft" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "lead_company_id_idx" ON "lead" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "lead_campaign_id_idx" ON "lead" USING btree ("campaign_id");--> statement-breakpoint
CREATE INDEX "message_lead_id_idx" ON "message" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "need_signal_lead_id_idx" ON "need_signal" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "score_event_lead_id_idx" ON "score_event" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "suppression_email_idx" ON "suppression" USING btree ("email");--> statement-breakpoint
CREATE INDEX "suppression_domain_idx" ON "suppression" USING btree ("domain");