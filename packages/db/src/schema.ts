import { sql } from 'drizzle-orm';
import {
  type AnyPgColumn,
  boolean,
  char,
  check,
  date,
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
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// ARCHITECTURE.md §6 (data model) and §12 (language readiness).

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();
const emptyTextArray = sql`'{}'::text[]`;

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
// `sending` is appended (Phases 1-7): an ALTER TYPE can only add values, not reorder them.
export const draftStatus = pgEnum('draft_status', [
  'pending_approval',
  'approved',
  'rejected',
  'sent',
  'sending',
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

// Phases 1-7.
export const mailboxProvider = pgEnum('mailbox_provider', ['fake', 'gmail', 'zoho']);
export const rejectionReason = pgEnum('rejection_reason', [
  'inaccurate_claim',
  'wrong_offer',
  'tone',
  'too_long',
  'not_a_fit',
  'compliance',
  'other',
]);
export const dataRequestKind = pgEnum('data_request_kind', ['access', 'erasure', 'grievance']);
export const dataRequestStatus = pgEnum('data_request_status', ['open', 'completed', 'rejected']);
export const consentChannel = pgEnum('consent_channel', ['whatsapp', 'phone']);
export const meetingSource = pgEnum('meeting_source', ['calendar', 'manual']);
export const modelStatus = pgEnum('model_status', [
  'candidate',
  'active',
  'rejected',
  'insufficient_data',
]);
export const experimentStatus = pgEnum('experiment_status', ['running', 'stopped']);
export const auditStatus = pgEnum('audit_status', ['ok', 'unreachable', 'robots_blocked', 'error']);
export const needsStatus = pgEnum('needs_status', ['pending', 'found', 'no_clear_need']);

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
  lastDiscoveredAt: timestamp('last_discovered_at', { withTimezone: true }),
  // Summary of the last discovery run (counts per step), shown on the Campaigns page.
  lastDiscovery: jsonb('last_discovery'),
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
    city: text('city'),
    // place_ids of Places duplicates merged into this company, so a re-run never pays for
    // their details again. Only ids are kept (Places terms allow storing place_id).
    altPlaceIds: text('alt_place_ids').array().notNull().default(emptyTextArray),
    websiteSource: fieldSource('website_source'),
    // Normalised name (+ city) used for fuzzy dedupe; our own derivation, never exported as
    // Places content.
    matchText: text('match_text'),
    socialLinks: jsonb('social_links'),
    // Our own derived bucket (not the review count).
    sizeBand: text('size_band'),
    locationsCount: integer('locations_count'),
    soleTrader: boolean('sole_trader'),
    confirmedBy: uuid('confirmed_by').references(() => user.id, { onDelete: 'set null' }),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
  },
  (t) => [
    index('company_name_trgm_idx').using('gin', sql`${t.name} gin_trgm_ops`),
    index('company_match_text_trgm_idx').using('gin', sql`${t.matchText} gin_trgm_ops`),
    index('company_domain_idx').on(t.domain),
    index('company_phone_idx').on(t.phoneE164),
    check('company_size_band_check', sql`${t.sizeBand} IN ('solo', 'small', 'medium', 'large')`),
  ],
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
    mxOk: boolean('mx_ok'),
    checkedAt: timestamp('checked_at', { withTimezone: true }),
  },
  (t) => [
    index('contact_company_id_idx').on(t.companyId),
    uniqueIndex('contact_company_email_uq').on(t.companyId, t.email),
  ],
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
    needsStatus: needsStatus('needs_status').notNull().default('pending'),
    analysis: jsonb('analysis'),
    scoringVersion: text('scoring_version'),
    stageChangedAt: timestamp('stage_changed_at', { withTimezone: true }),
    lostReason: text('lost_reason'),
    disqualifiedReason: text('disqualified_reason'),
  },
  (t) => [
    index('lead_company_id_idx').on(t.companyId),
    index('lead_campaign_id_idx').on(t.campaignId),
    index('lead_stage_idx').on(t.stage),
    index('lead_grade_idx').on(t.grade),
    // One lead per (company, campaign); NULL campaigns count as equal, so a company has at
    // most one campaign-less lead. Discovery inserts with ON CONFLICT DO NOTHING.
    unique('lead_company_campaign_uq').on(t.companyId, t.campaignId).nullsNotDistinct(),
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
    status: auditStatus('status').notNull().default('ok'),
    pagesCrawled: integer('pages_crawled').notNull().default(0),
    siteLanguage: text('site_language'),
    perfProvider: text('perf_provider'),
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
    ruleKey: text('rule_key'),
    evidenceRefs: text('evidence_refs').array().notNull().default(emptyTextArray),
    createdAt: createdAt(),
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
    contactId: uuid('contact_id').references(() => contact.id, { onDelete: 'set null' }),
    followUpNumber: smallint('follow_up_number'),
    inReplyToMessageId: uuid('in_reply_to_message_id').references((): AnyPgColumn => message.id, {
      onDelete: 'set null',
    }),
    evidence: jsonb('evidence'),
    // The model's text before any human edit, kept for the learning loop.
    originalSubject: text('original_subject'),
    originalBody: text('original_body'),
    // Hash of the approved subject + body; the send path refuses a draft that changed after.
    approvedHash: text('approved_hash'),
    rejectionReason: rejectionReason('rejection_reason'),
    experimentKey: text('experiment_key'),
    scheduledFor: timestamp('scheduled_for', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('draft_lead_id_idx').on(t.leadId), index('draft_status_idx').on(t.status)],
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
    draftId: uuid('draft_id').references((): AnyPgColumn => draft.id, { onDelete: 'set null' }),
    mailboxId: text('mailbox_id').references(() => mailbox.id),
    rfcMessageId: text('rfc_message_id'),
    inReplyTo: text('in_reply_to'),
    references: text('references').array().notNull().default(emptyTextArray),
    fromEmail: text('from_email'),
    toEmail: text('to_email'),
    toDomain: text('to_domain'),
    isBounce: boolean('is_bounce').notNull().default(false),
    bounceType: text('bounce_type'),
    isAutoReply: boolean('is_auto_reply').notNull().default(false),
    isComplaint: boolean('is_complaint').notNull().default(false),
    nonEnglish: boolean('non_english').notNull().default(false),
    model: text('model'),
    provider: text('provider'),
  },
  (t) => [
    index('message_lead_id_idx').on(t.leadId),
    // The mailbox delivers a message once per provider id, however often it is polled.
    uniqueIndex('message_mailbox_provider_uq').on(t.mailboxId, t.providerMsgId),
    index('message_thread_id_idx').on(t.threadId),
    index('message_rfc_message_id_idx').on(t.rfcMessageId),
    index('message_direction_sent_at_idx').on(t.direction, t.sentAt),
    index('message_to_domain_sent_at_idx').on(t.toDomain, t.sentAt),
  ],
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
    scoringVersion: text('scoring_version'),
    trigger: text('trigger'),
    modelVersion: text('model_version'),
  },
  (t) => [index('score_event_lead_id_idx').on(t.leadId)],
);

export const apiUsage = pgTable(
  'api_usage',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    provider: text('provider').notNull(),
    endpoint: text('endpoint').notNull(),
    units: integer('units').notNull().default(1),
    costUsd: doublePrecision('cost_usd').notNull().default(0),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    campaignId: uuid('campaign_id').references(() => campaign.id, { onDelete: 'set null' }),
  },
  (t) => [index('api_usage_provider_at_idx').on(t.provider, t.at)],
);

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
  crmPreset: text('crm_preset'),
  filePath: text('file_path'),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

// --- Phases 1-7 tables ------------------------------------------------------

// One row per sending mailbox (one per country). `id` is a short stable key, e.g. 'in', 'us'.
export const mailbox = pgTable(
  'mailbox',
  {
    id: text('id').primaryKey(),
    country: char('country', { length: 2 }).notNull(),
    fromAddress: text('from_address').notNull(),
    unsubscribeAddress: text('unsubscribe_address').notNull(),
    provider: mailboxProvider('provider').notNull().default('fake'),
    dailyNewContactCap: integer('daily_new_contact_cap').notNull().default(30),
    warmupStartedAt: timestamp('warmup_started_at', { withTimezone: true }),
    paused: boolean('paused').notNull().default(false),
    pausedReason: text('paused_reason'),
    // Provider poll position (Gmail history id, IMAP UID); inbound mail is polled, never pushed.
    pollCursor: text('poll_cursor'),
    lastPolledAt: timestamp('last_polled_at', { withTimezone: true }),
  },
  (t) => [
    check('mailbox_daily_new_contact_cap_range', sql`${t.dailyNewContactCap} BETWEEN 1 AND 100`),
  ],
);

export const appSetting = pgTable('app_setting', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedBy: uuid('updated_by').references(() => user.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const holiday = pgTable(
  'holiday',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    country: char('country', { length: 2 }).notNull(),
    date: date('date').notNull(),
    name: text('name').notNull(),
    createdBy: uuid('created_by').references(() => user.id, { onDelete: 'set null' }),
  },
  (t) => [unique('holiday_country_date_uq').on(t.country, t.date)],
);

export const scoringConfig = pgTable(
  'scoring_config',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    version: integer('version').notNull().unique(),
    config: jsonb('config').notNull(),
    note: text('note'),
    isActive: boolean('is_active').notNull().default(false),
    // RESTRICT: a scoring change must keep naming who made it.
    createdBy: uuid('created_by').references(() => user.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
  },
  // At most one active config.
  (t) => [
    uniqueIndex('scoring_config_one_active_uq')
      .on(t.isActive)
      .where(sql`is_active`),
  ],
);

export const meeting = pgTable(
  'meeting',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => lead.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id').references(() => contact.id, { onDelete: 'set null' }),
    startsAt: timestamp('starts_at', { withTimezone: true }).notNull(),
    source: meetingSource('source').notNull(),
    calendarEventId: text('calendar_event_id').unique(),
    createdAt: createdAt(),
  },
  (t) => [index('meeting_lead_id_idx').on(t.leadId)],
);

// Consent to be contacted on WhatsApp or by phone, recorded by a person (never inferred).
export const consent = pgTable(
  'consent',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    leadId: uuid('lead_id')
      .notNull()
      .references(() => lead.id, { onDelete: 'cascade' }),
    contactId: uuid('contact_id').references(() => contact.id, { onDelete: 'set null' }),
    channel: consentChannel('channel').notNull(),
    phoneE164: text('phone_e164'),
    evidenceMessageId: uuid('evidence_message_id').references(() => message.id, {
      onDelete: 'set null',
    }),
    recordedBy: uuid('recorded_by')
      .notNull()
      .references(() => user.id, { onDelete: 'restrict' }),
    grantedAt: timestamp('granted_at', { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (t) => [index('consent_lead_id_idx').on(t.leadId)],
);

// Data subject requests (access, erasure) and grievances. Every row names an email or a
// domain, stored lower-case.
export const dataRequest = pgTable(
  'data_request',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: dataRequestKind('kind').notNull(),
    status: dataRequestStatus('status').notNull().default('open'),
    email: text('email'),
    domain: text('domain'),
    country: char('country', { length: 2 }),
    details: text('details'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    dueAt: timestamp('due_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    handledBy: uuid('handled_by').references(() => user.id, { onDelete: 'set null' }),
    exportLogId: uuid('export_log_id').references(() => exportLog.id, { onDelete: 'set null' }),
  },
  (t) => [
    check('data_request_email_or_domain', sql`${t.email} IS NOT NULL OR ${t.domain} IS NOT NULL`),
    check('data_request_email_lower', sql`${t.email} = lower(${t.email})`),
    check('data_request_domain_lower', sql`${t.domain} = lower(${t.domain})`),
  ],
);

export const conversionModel = pgTable(
  'conversion_model',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    version: integer('version').notNull().unique(),
    status: modelStatus('status').notNull(),
    trainedAt: timestamp('trained_at', { withTimezone: true }).notNull().defaultNow(),
    nTrain: integer('n_train'),
    nHoldout: integer('n_holdout'),
    features: text('features').array().notNull(),
    coefficients: jsonb('coefficients'),
    intercept: doublePrecision('intercept'),
    metrics: jsonb('metrics'),
    createdBy: uuid('created_by').references(() => user.id, { onDelete: 'set null' }),
  },
  // At most one active model.
  (t) => [
    uniqueIndex('conversion_model_one_active_uq')
      .on(t.status)
      .where(sql`status = 'active'`),
  ],
);

export const experiment = pgTable('experiment', {
  id: uuid('id').primaryKey().defaultRandom(),
  key: text('key').notNull().unique(),
  promptName: text('prompt_name').notNull(),
  arms: text('arms').array().notNull(),
  status: experimentStatus('status').notNull().default('running'),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  stoppedAt: timestamp('stopped_at', { withTimezone: true }),
  createdBy: uuid('created_by').references(() => user.id, { onDelete: 'set null' }),
});

export const weeklyReport = pgTable(
  'weekly_report',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    kind: text('kind').notNull(),
    periodStart: date('period_start').notNull(),
    payload: jsonb('payload').notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique('weekly_report_kind_period_uq').on(t.kind, t.periodStart)],
);
