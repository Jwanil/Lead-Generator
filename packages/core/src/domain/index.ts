// Shared domain constants. Each array matches its pgEnum in packages/db/src/schema.ts exactly
// (packages/db/src/enums.test.ts asserts it), so core stays free of DB imports.

export const LEAD_STAGES = [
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
] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];

export const NEED_SERVICES = [
  'website',
  'website_redesign',
  'automation',
  'agentic_workflow',
  'ai_assistant',
  'custom_software',
  'ecommerce',
  'booking',
  'seo_local',
] as const;
export type NeedService = (typeof NEED_SERVICES)[number];

export const DRAFT_KINDS = ['first_touch', 'follow_up', 'reply'] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];

export const DRAFT_STATUSES = [
  'pending_approval',
  'approved',
  'rejected',
  'sent',
  'sending',
] as const;
export type DraftStatus = (typeof DRAFT_STATUSES)[number];

export const CONTACT_STATUSES = ['active', 'bounced', 'unsubscribed', 'do_not_contact'] as const;
export type ContactStatus = (typeof CONTACT_STATUSES)[number];

export const SUPPRESSION_REASONS = [
  'unsubscribed',
  'bounced',
  'complaint',
  'manual',
  'legal_request',
] as const;
export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number];

export const FIELD_SOURCES = ['website', 'manual', 'places'] as const;
export type FieldSource = (typeof FIELD_SOURCES)[number];

export const REJECTION_REASONS = [
  'inaccurate_claim',
  'wrong_offer',
  'tone',
  'too_long',
  'not_a_fit',
  'compliance',
  'other',
] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

export const ROLES = ['admin', 'reviewer', 'sales', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

export const GRADES = ['A', 'B', 'C', 'D', 'F'] as const;
export type Grade = (typeof GRADES)[number];

export type SizeBand = 'solo' | 'small' | 'medium' | 'large';

/**
 * One line of a score or need explanation. `text` is plain English ("No website") stored as
 * data; `code` and `params` keep it translatable later.
 */
export interface Reason {
  code: string;
  text: string;
  points: number;
  params?: Record<string, string | number>;
}

export const CURRENCY_BY_COUNTRY = {
  IN: 'INR',
  US: 'USD',
  GB: 'GBP',
  CA: 'CAD',
  AU: 'AUD',
  SG: 'SGD',
  AE: 'AED',
} as const satisfies Record<string, string>;

/** `activity.type` values. Payloads hold ids and codes only, never email bodies or addresses. */
export const ACTIVITY_TYPES = {
  leadCreated: 'lead.created',
  companyEnriched: 'company.enriched',
  auditCompleted: 'audit.completed',
  needsAnalyzed: 'needs.analyzed',
  scoreUpdated: 'score.updated',
  stageChanged: 'stage.changed',
  draftCreated: 'draft.created',
  draftBlocked: 'draft.blocked',
  draftInvalid: 'draft.invalid',
  draftApproved: 'draft.approved',
  draftRejected: 'draft.rejected',
  emailSent: 'email.sent',
  sendBlocked: 'send.blocked',
  sendDeferred: 'send.deferred',
  emailReceived: 'email.received',
  emailBounced: 'email.bounced',
  emailAutoReply: 'email.auto_reply',
  replyClassified: 'reply.classified',
  suppressed: 'suppressed',
  whatsappRequested: 'whatsapp.requested',
  consentRecorded: 'consent.recorded',
  meetingBooked: 'meeting.booked',
  sequenceExhausted: 'sequence.exhausted',
  note: 'note',
  notificationSent: 'notification.sent',
  detailsConfirmed: 'details.confirmed',
} as const;
export type ActivityType = (typeof ACTIVITY_TYPES)[keyof typeof ACTIVITY_TYPES];
