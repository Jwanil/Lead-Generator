CREATE TYPE "public"."audit_status" AS ENUM('ok', 'unreachable', 'robots_blocked', 'error');--> statement-breakpoint
CREATE TYPE "public"."consent_channel" AS ENUM('whatsapp', 'phone');--> statement-breakpoint
CREATE TYPE "public"."data_request_kind" AS ENUM('access', 'erasure', 'grievance');--> statement-breakpoint
CREATE TYPE "public"."data_request_status" AS ENUM('open', 'completed', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."experiment_status" AS ENUM('running', 'stopped');--> statement-breakpoint
CREATE TYPE "public"."mailbox_provider" AS ENUM('fake', 'gmail', 'zoho');--> statement-breakpoint
CREATE TYPE "public"."meeting_source" AS ENUM('calendar', 'manual');--> statement-breakpoint
CREATE TYPE "public"."model_status" AS ENUM('candidate', 'active', 'rejected', 'insufficient_data');--> statement-breakpoint
CREATE TYPE "public"."needs_status" AS ENUM('pending', 'found', 'no_clear_need');--> statement-breakpoint
CREATE TYPE "public"."rejection_reason" AS ENUM('inaccurate_claim', 'wrong_offer', 'tone', 'too_long', 'not_a_fit', 'compliance', 'other');--> statement-breakpoint
ALTER TYPE "public"."draft_status" ADD VALUE 'sending';--> statement-breakpoint
CREATE TABLE "app_setting" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "consent" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"contact_id" uuid,
	"channel" "consent_channel" NOT NULL,
	"phone_e164" text,
	"evidence_message_id" uuid,
	"recorded_by" uuid NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "conversion_model" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version" integer NOT NULL,
	"status" "model_status" NOT NULL,
	"trained_at" timestamp with time zone DEFAULT now() NOT NULL,
	"n_train" integer,
	"n_holdout" integer,
	"features" text[] NOT NULL,
	"coefficients" jsonb,
	"intercept" double precision,
	"metrics" jsonb,
	"created_by" uuid,
	CONSTRAINT "conversion_model_version_unique" UNIQUE("version")
);
--> statement-breakpoint
CREATE TABLE "data_request" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "data_request_kind" NOT NULL,
	"status" "data_request_status" DEFAULT 'open' NOT NULL,
	"email" text,
	"domain" text,
	"country" char(2),
	"details" text,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"due_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"handled_by" uuid,
	"export_log_id" uuid,
	CONSTRAINT "data_request_email_or_domain" CHECK ("data_request"."email" IS NOT NULL OR "data_request"."domain" IS NOT NULL),
	CONSTRAINT "data_request_email_lower" CHECK ("data_request"."email" = lower("data_request"."email")),
	CONSTRAINT "data_request_domain_lower" CHECK ("data_request"."domain" = lower("data_request"."domain"))
);
--> statement-breakpoint
CREATE TABLE "experiment" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"prompt_name" text NOT NULL,
	"arms" text[] NOT NULL,
	"status" "experiment_status" DEFAULT 'running' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"stopped_at" timestamp with time zone,
	"created_by" uuid,
	CONSTRAINT "experiment_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "holiday" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"country" char(2) NOT NULL,
	"date" date NOT NULL,
	"name" text NOT NULL,
	"created_by" uuid,
	CONSTRAINT "holiday_country_date_uq" UNIQUE("country","date")
);
--> statement-breakpoint
CREATE TABLE "mailbox" (
	"id" text PRIMARY KEY NOT NULL,
	"country" char(2) NOT NULL,
	"from_address" text NOT NULL,
	"unsubscribe_address" text NOT NULL,
	"provider" "mailbox_provider" DEFAULT 'fake' NOT NULL,
	"daily_new_contact_cap" integer DEFAULT 30 NOT NULL,
	"warmup_started_at" timestamp with time zone,
	"paused" boolean DEFAULT false NOT NULL,
	"paused_reason" text,
	"poll_cursor" text,
	"last_polled_at" timestamp with time zone,
	CONSTRAINT "mailbox_daily_new_contact_cap_range" CHECK ("mailbox"."daily_new_contact_cap" BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE TABLE "meeting" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lead_id" uuid NOT NULL,
	"contact_id" uuid,
	"starts_at" timestamp with time zone NOT NULL,
	"source" "meeting_source" NOT NULL,
	"calendar_event_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "meeting_calendar_event_id_unique" UNIQUE("calendar_event_id")
);
--> statement-breakpoint
CREATE TABLE "scoring_config" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"version" integer NOT NULL,
	"config" jsonb NOT NULL,
	"note" text,
	"is_active" boolean DEFAULT false NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scoring_config_version_unique" UNIQUE("version")
);
--> statement-breakpoint
CREATE TABLE "weekly_report" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"period_start" date NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "weekly_report_kind_period_uq" UNIQUE("kind","period_start")
);
--> statement-breakpoint
ALTER TABLE "api_usage" ADD COLUMN "campaign_id" uuid;--> statement-breakpoint
ALTER TABLE "audit" ADD COLUMN "status" "audit_status" DEFAULT 'ok' NOT NULL;--> statement-breakpoint
ALTER TABLE "audit" ADD COLUMN "pages_crawled" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "audit" ADD COLUMN "site_language" text;--> statement-breakpoint
ALTER TABLE "audit" ADD COLUMN "perf_provider" text;--> statement-breakpoint
ALTER TABLE "campaign" ADD COLUMN "last_discovered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "campaign" ADD COLUMN "last_discovery" jsonb;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "city" text;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "alt_place_ids" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "website_source" "field_source";--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "match_text" text;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "social_links" jsonb;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "size_band" text;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "locations_count" integer;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "sole_trader" boolean;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "confirmed_by" uuid;--> statement-breakpoint
ALTER TABLE "company" ADD COLUMN "confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN "mx_ok" boolean;--> statement-breakpoint
ALTER TABLE "contact" ADD COLUMN "checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "draft" ADD COLUMN "contact_id" uuid;--> statement-breakpoint
ALTER TABLE "draft" ADD COLUMN "follow_up_number" smallint;--> statement-breakpoint
ALTER TABLE "draft" ADD COLUMN "in_reply_to_message_id" uuid;--> statement-breakpoint
ALTER TABLE "draft" ADD COLUMN "evidence" jsonb;--> statement-breakpoint
ALTER TABLE "draft" ADD COLUMN "original_subject" text;--> statement-breakpoint
ALTER TABLE "draft" ADD COLUMN "original_body" text;--> statement-breakpoint
ALTER TABLE "draft" ADD COLUMN "approved_hash" text;--> statement-breakpoint
ALTER TABLE "draft" ADD COLUMN "rejection_reason" "rejection_reason";--> statement-breakpoint
ALTER TABLE "draft" ADD COLUMN "experiment_key" text;--> statement-breakpoint
ALTER TABLE "draft" ADD COLUMN "scheduled_for" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "draft" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "export_log" ADD COLUMN "crm_preset" text;--> statement-breakpoint
ALTER TABLE "export_log" ADD COLUMN "file_path" text;--> statement-breakpoint
ALTER TABLE "export_log" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN "needs_status" "needs_status" DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN "analysis" jsonb;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN "scoring_version" text;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN "stage_changed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN "lost_reason" text;--> statement-breakpoint
ALTER TABLE "lead" ADD COLUMN "disqualified_reason" text;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "draft_id" uuid;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "mailbox_id" text;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "rfc_message_id" text;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "in_reply_to" text;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "references" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "from_email" text;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "to_email" text;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "to_domain" text;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "is_bounce" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "bounce_type" text;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "is_auto_reply" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "is_complaint" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "non_english" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "model" text;--> statement-breakpoint
ALTER TABLE "message" ADD COLUMN "provider" text;--> statement-breakpoint
ALTER TABLE "need_signal" ADD COLUMN "rule_key" text;--> statement-breakpoint
ALTER TABLE "need_signal" ADD COLUMN "evidence_refs" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "need_signal" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "score_event" ADD COLUMN "scoring_version" text;--> statement-breakpoint
ALTER TABLE "score_event" ADD COLUMN "trigger" text;--> statement-breakpoint
ALTER TABLE "score_event" ADD COLUMN "model_version" text;--> statement-breakpoint
ALTER TABLE "app_setting" ADD CONSTRAINT "app_setting_updated_by_app_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent" ADD CONSTRAINT "consent_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent" ADD CONSTRAINT "consent_contact_id_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contact"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent" ADD CONSTRAINT "consent_evidence_message_id_message_id_fk" FOREIGN KEY ("evidence_message_id") REFERENCES "public"."message"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent" ADD CONSTRAINT "consent_recorded_by_app_user_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversion_model" ADD CONSTRAINT "conversion_model_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_request" ADD CONSTRAINT "data_request_handled_by_app_user_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_request" ADD CONSTRAINT "data_request_export_log_id_export_log_id_fk" FOREIGN KEY ("export_log_id") REFERENCES "public"."export_log"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "experiment" ADD CONSTRAINT "experiment_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holiday" ADD CONSTRAINT "holiday_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting" ADD CONSTRAINT "meeting_lead_id_lead_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."lead"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meeting" ADD CONSTRAINT "meeting_contact_id_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contact"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scoring_config" ADD CONSTRAINT "scoring_config_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "consent_lead_id_idx" ON "consent" USING btree ("lead_id");--> statement-breakpoint
CREATE UNIQUE INDEX "conversion_model_one_active_uq" ON "conversion_model" USING btree ("status") WHERE status = 'active';--> statement-breakpoint
CREATE INDEX "meeting_lead_id_idx" ON "meeting" USING btree ("lead_id");--> statement-breakpoint
CREATE UNIQUE INDEX "scoring_config_one_active_uq" ON "scoring_config" USING btree ("is_active") WHERE is_active;--> statement-breakpoint
ALTER TABLE "api_usage" ADD CONSTRAINT "api_usage_campaign_id_campaign_id_fk" FOREIGN KEY ("campaign_id") REFERENCES "public"."campaign"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company" ADD CONSTRAINT "company_confirmed_by_app_user_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."app_user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft" ADD CONSTRAINT "draft_contact_id_contact_id_fk" FOREIGN KEY ("contact_id") REFERENCES "public"."contact"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "draft" ADD CONSTRAINT "draft_in_reply_to_message_id_message_id_fk" FOREIGN KEY ("in_reply_to_message_id") REFERENCES "public"."message"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_draft_id_draft_id_fk" FOREIGN KEY ("draft_id") REFERENCES "public"."draft"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message" ADD CONSTRAINT "message_mailbox_id_mailbox_id_fk" FOREIGN KEY ("mailbox_id") REFERENCES "public"."mailbox"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_usage_provider_at_idx" ON "api_usage" USING btree ("provider","at");--> statement-breakpoint
CREATE INDEX "company_match_text_trgm_idx" ON "company" USING gin ("match_text" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "company_domain_idx" ON "company" USING btree ("domain");--> statement-breakpoint
CREATE INDEX "company_phone_idx" ON "company" USING btree ("phone_e164");--> statement-breakpoint
CREATE UNIQUE INDEX "contact_company_email_uq" ON "contact" USING btree ("company_id","email");--> statement-breakpoint
CREATE INDEX "draft_status_idx" ON "draft" USING btree ("status");--> statement-breakpoint
CREATE INDEX "lead_stage_idx" ON "lead" USING btree ("stage");--> statement-breakpoint
CREATE INDEX "lead_grade_idx" ON "lead" USING btree ("grade");--> statement-breakpoint
CREATE UNIQUE INDEX "message_mailbox_provider_uq" ON "message" USING btree ("mailbox_id","provider_msg_id");--> statement-breakpoint
CREATE INDEX "message_thread_id_idx" ON "message" USING btree ("thread_id");--> statement-breakpoint
CREATE INDEX "message_rfc_message_id_idx" ON "message" USING btree ("rfc_message_id");--> statement-breakpoint
CREATE INDEX "message_direction_sent_at_idx" ON "message" USING btree ("direction","sent_at");--> statement-breakpoint
CREATE INDEX "message_to_domain_sent_at_idx" ON "message" USING btree ("to_domain","sent_at");--> statement-breakpoint
ALTER TABLE "lead" ADD CONSTRAINT "lead_company_campaign_uq" UNIQUE NULLS NOT DISTINCT("company_id","campaign_id");--> statement-breakpoint
ALTER TABLE "company" ADD CONSTRAINT "company_size_band_check" CHECK ("company"."size_band" IN ('solo', 'small', 'medium', 'large'));