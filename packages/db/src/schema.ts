import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  char,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  real,
  smallint,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

// ARCHITECTURE.md §6 (data model) and §12 (language readiness).

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

// --- Enums ---------------------------------------------------------------

export const fieldSource = pgEnum('field_source', ['website', 'manual', 'places']);
export const companySource = pgEnum('company_source', ['places', 'search', 'manual']);
export const consentBasis = pgEnum('consent_basis', ['legitimate_interest', 'consent']);
export const contactStatus = pgEnum('contact_status', [
  'active',
  'bounced',
  'unsubscribed',
  'do_not_contact',
]);
export const leadStage = pgEnum('lead_stage', [
  'new',
  'qualified',
  'approved_to_contact',
  'contacted',
  'replied',
  'meeting_booked',
  'proposal_sent',
  'won',
  'lost',
  'disqualified',
]);
export const needService = pgEnum('need_service', [
  'website',
  'website_redesign',
  'automation',
  'agentic_workflow',
  'ai_assistant',
  'custom_software',
  'ecommerce',
  'booking',
  'seo_local',
]);
export const needSource = pgEnum('need_source', ['rule', 'llm']);
export const draftKind = pgEnum('draft_kind', ['first_touch', 'follow_up', 'reply']);
export const draftStatus = pgEnum('draft_status', [
  'pending_approval',
  'approved',
  'rejected',
  'sent',
]);
export const messageDirection = pgEnum('message_direction', ['out', 'in']);
export const countryTier = pgEnum('country_tier', ['primary', 'secondary', 'restricted']);
export const phoneOutreach = pgEnum('phone_outreach', ['none', 'manual_only']);
export const suppressionReason = pgEnum('suppression_reason', [
  'unsubscribed',
  'bounced',
  'complaint',
  'manual',
  'legal_request',
]);
export const activityActor = pgEnum('activity_actor', ['system', 'user', 'llm']);
export const exportFormat = pgEnum('export_format', [
  'csv',
  'xlsx',
  'pdf',
  'html',
  'json',
  'crm_preset',
  'gsheets',
]);
export const userRole = pgEnum('user_role', ['admin', 'reviewer', 'sales', 'viewer']);
export type Role = (typeof userRole.enumValues)[number];

// --- Tables --------------------------------------------------------------

// Table is `app_user` because `user` is a reserved word in Postgres.
export const user = pgTable('app_user', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  role: userRole('role').notNull(),
});

export const campaign = pgTable('campaign', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  country: char('country', { length: 2 }).notNull(),
  industries: text('industries')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  placeTypes: text('place_types')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  locations: jsonb('locations'),
  radiusM: integer('radius_m'),
  servicesFocus: text('services_focus')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  status: text('status').notNull().default('draft'),
  dailySendCap: integer('daily_send_cap'),
  createdBy: uuid('created_by').references(() => user.id, { onDelete: 'set null' }),
  createdAt: createdAt(),
});

// Fields with source 'places' (name, phone_e164, address_text) are refreshed on a
// schedule, never exported, and never treated as permanent (Google Places terms).
export const company = pgTable(
  'company',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    placeId: text('place_id').unique(),
    name: text('name').notNull(),
    domain: text('domain'),
    phoneE164: text('phone_e164'),
    addressText: text('address_text'),
    nameSource: fieldSource('name_source').notNull(),
    phoneSource: fieldSource('phone_source'),
    addressSource: fieldSource('address_source'),
    category: text('category'),
    country: char('country', { length: 2 }).notNull(),
    region: text('region'),
    timezone: text('timezone'),
    currency: char('currency', { length: 3 }),
    siteLanguage: text('site_language'),
    websiteUrl: text('website_url'),
    hasWebsite: boolean('has_website').notNull().default(false),
    source: companySource('source').notNull(),
    cityTier: smallint('city_tier'),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastRefreshedAt: timestamp('last_refreshed_at', { withTimezone: true }),
  },
  (t) => [index('company_name_trgm_idx').using('gin', sql`${t.name} gin_trgm_ops`)],
);

export const contact = pgTable(
  'contact',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => company.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    emailSourceUrl: text('email_source_url'),
    roleAddress: boolean('role_address').notNull().default(false),
    name: text('name'),
    title: text('title'),
    consentBasis: consentBasis('consent_basis').notNull(),
    status: contactStatus('status').notNull().default('active'),
  },
  (t) => [index('contact_company_id_idx').on(t.companyId)],
);

export const lead = pgTable(
  'lead',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => company.id, { onDelete: 'cascade' }),
    campaignId: uuid('campaign_id').references(() => campaign.id, { onDelete: 'set null' }),
    stage: leadStage('stage').notNull().default('new'),
    ownerUserId: uuid('owner_user_id').references(() => user.id, { onDelete: 'set null' }),
    fitScore: integer('fit_score'),
    engagementScore: integer('engagement_score'),
    conversionScore: integer('conversion_score'),
    grade: char('grade', { length: 1 }),
    scoreExplanation: jsonb('score_explanation'),
    nextActionAt: timestamp('next_action_at', { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('lead_company_id_idx').on(t.companyId),
    index('lead_campaign_id_idx').on(t.campaignId),
  ],
);

export const audit = pgTable(
  'audit',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    companyId: uuid('company_id')
      .notNull()
      .references(() => company.id, { onDelete: 'cascade' }),
    runAt: timestamp('run_at', { withTimezone: true }).notNull().defaultNow(),
    url: text('url').notNull(),
    lighthouse: jsonb('lighthouse'),
    https: boolean('https'),
    mobileOk: boolean('mobile_ok'),
    tech: jsonb('tech'),
    widgets: jsonb('widgets'),
    emailsFound: text('emails_found')
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    screenshotKey: text('screenshot_key'),
    raw: jsonb('raw'),
  },
  (t) => [index('audit_company_id_idx').on(t.companyId)],
);

export const needSignal = pgTable(
  'need_signal',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => lead.id, { onDelete: 'cascade' }),
    service: needService('service').notNull(),
    evidence: text('evidence').notNull(),
    confidence: real('confidence').notNull(),
    source: needSource('source').notNull(),
  },
  (t) => [index('need_signal_lead_id_idx').on(t.leadId)],
);

export const draft = pgTable(
  'draft',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => lead.id, { onDelete: 'cascade' }),
    kind: draftKind('kind').notNull(),
    language: text('language').notNull().default('en'),
    // Set when a draft is a translation of another draft (later phase).
    sourceDraftId: uuid('source_draft_id').references((): AnyPgColumn => draft.id, {
      onDelete: 'set null',
    }),
    subject: text('subject').notNull(),
    body: text('body').notNull(),
    model: text('model'),
    provider: text('provider'),
    promptVersion: text('prompt_version'),
    status: draftStatus('status').notNull().default('pending_approval'),
    // RESTRICT, not SET NULL: deleting a reviewer must not erase who approved a draft.
    reviewerUserId: uuid('reviewer_user_id').references(() => user.id, { onDelete: 'restrict' }),
    reviewNote: text('review_note'),
    createdAt: createdAt(),
    approvedAt: timestamp('approved_at', { withTimezone: true }),
  },
  (t) => [index('draft_lead_id_idx').on(t.leadId)],
);

export const message = pgTable(
  'message',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => lead.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id').references(() => contact.id, { onDelete: 'set null' }),
    direction: messageDirection('direction').notNull(),
    providerMsgId: text('provider_msg_id'),
    threadId: text('thread_id'),
    subject: text('subject'),
    bodyText: text('body_text'),
    language: text('language').notNull().default('en'),
    detectedLanguage: text('detected_language'),
    // Filled only when translation is enabled.
    translationEn: text('translation_en'),
    promptVersion: text('prompt_version'),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    receivedAt: timestamp('received_at', { withTimezone: true }),
    classification: jsonb('classification'),
  },
  (t) => [index('message_lead_id_idx').on(t.leadId)],
);

export const countryPolicy = pgTable('country_policy', {
  country: char('country', { length: 2 }).primaryKey(),
  tier: countryTier('tier').notNull(),
  emailAllowed: boolean('email_allowed').notNull().default(false),
  requiresConsent: boolean('requires_consent').notNull().default(true),
  allowSoleTraders: boolean('allow_sole_traders').notNull().default(false),
  phoneOutreach: phoneOutreach('phone_outreach').notNull().default('none'),
  footerTemplateKey: text('footer_template_key'),
  privacyNoticeUrl: text('privacy_notice_url'),
  legalBasisNote: text('legal_basis_note'),
  sendDays: integer('send_days')
    .array()
    .notNull()
    .default(sql`'{}'::int[]`),
  sendWindowLocal: text('send_window_local'),
  dailyCap: integer('daily_cap'),
  // RESTRICT, not SET NULL: the legal sign-off must keep naming its reviewer.
  reviewedBy: uuid('reviewed_by').references(() => user.id, { onDelete: 'restrict' }),
  reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
});

// Append-only: a trigger (see migrations) rejects UPDATE, DELETE and TRUNCATE.
// Every row names an email or a domain, stored lower-case so lookups can use the indexes.
export const suppression = pgTable(
  'suppression',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: text('email'),
    domain: text('domain'),
    reason: suppressionReason('reason').notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check('suppression_email_or_domain', sql`${t.email} IS NOT NULL OR ${t.domain} IS NOT NULL`),
    check('suppression_email_lower', sql`${t.email} = lower(${t.email})`),
    check('suppression_domain_lower', sql`${t.domain} = lower(${t.domain})`),
    index('suppression_email_idx').on(t.email),
    index('suppression_domain_idx').on(t.domain),
  ],
);

export const activity = pgTable(
  'activity',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => lead.id, { onDelete: 'cascade' }),
    actor: activityActor('actor').notNull(),
    type: text('type').notNull(),
    payload: jsonb('payload'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('activity_lead_id_idx').on(t.leadId)],
);

export const scoreEvent = pgTable(
  'score_event',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => lead.id, { onDelete: 'cascade' }),
    fit: integer('fit'),
    engagement: integer('engagement'),
    conversion: integer('conversion'),
    grade: char('grade', { length: 1 }),
    reasons: jsonb('reasons'),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('score_event_lead_id_idx').on(t.leadId)],
);

export const apiUsage = pgTable('api_usage', {
  id: uuid('id').primaryKey().defaultRandom(),
  provider: text('provider').notNull(),
  endpoint: text('endpoint').notNull(),
  units: integer('units').notNull().default(1),
  costUsd: doublePrecision('cost_usd').notNull().default(0),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
});

export const exportLog = pgTable('export_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').references(() => user.id, { onDelete: 'set null' }),
  format: exportFormat('format').notNull(),
  page: text('page'),
  filters: jsonb('filters'),
  columns: text('columns')
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  rowCount: integer('row_count').notNull(),
  fileName: text('file_name'),
  encrypted: boolean('encrypted').notNull().default(false),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
});
