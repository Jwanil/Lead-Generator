import type { DraftKind } from '@leadgen/core/domain';

// Typed payloads and job names per queue. Custom job ids use `.` as the separator, never `:`
// (BullMQ reserves `:` in its keys).

export type ScoreTrigger =
  | 'needs_analyzed'
  | 'reply'
  | 'sequence_exhausted'
  | 'config_changed'
  | 'manual'
  | 'bounce'
  | 'meeting';

/** What made the web app ask for a send sweep (an operational block was lifted). */
export type SendSweepTrigger = 'kill_switch_off' | 'mailbox_unpaused' | 'campaign_resumed';

export interface JobPayloads {
  discover: { campaignId: string; requestedBy: string | null };
  dedupe: { campaignId: string; placeId: string; city: string | null; via: 'text' | 'nearby' };
  enrich: { companyId: string; leadId: string };
  audit: { companyId: string; leadId: string };
  'analyze-needs': { leadId: string };
  score: { leadId: string; trigger: ScoreTrigger; messageId?: string };
  draft: {
    leadId: string;
    kind: DraftKind;
    contactId?: string;
    followUpNumber?: 1 | 2;
    inReplyToMessageId?: string;
    suggested?: { subject: string; body: string };
    reason?: 'manual' | 'sequence' | 'not_now_date' | 'bounce_retry';
  };
  /** attempt counts mailer failures (Task 23) */
  send: { draftId: string; attempt?: number };
  'ingest-reply': { mailboxId: string };
  'classify-reply': { messageId: string };
  'follow-up': Record<string, never>;
  calendar: Record<string, never>;
  notify: { leadId: string; messageId: string };
  /** `trigger` is set on `send-sweep` jobs the web app enqueues (absent on the hourly run). */
  maintenance: { trigger?: SendSweepTrigger };
  learning: Record<string, never>;
  system: Record<string, never>;
}

export interface JobNames {
  discover: 'run';
  dedupe: 'place';
  enrich: 'company';
  audit: 'site';
  'analyze-needs': 'lead';
  score: 'lead';
  draft: 'create';
  send: 'draft';
  'ingest-reply': 'poll';
  'classify-reply': 'message';
  'follow-up': 'scan';
  calendar: 'poll';
  notify: 'a-grade-reply';
  maintenance: 'retention' | 'export-cleanup' | 'deliverability' | 'places-refresh' | 'send-sweep';
  learning: 'train-model' | 'rejection-summary' | 'ab-report';
  system: 'heartbeat';
}

/** UTC minute stamp, YYYYMMDDHHmm. */
export function minuteStamp(d: Date): string {
  return d.toISOString().slice(0, 16).replace(/[-T:]/g, '');
}

export const jobIds = {
  dedupe: (campaignId: string, placeId: string) => `dedupe.${campaignId}.${placeId}`,
  enrich: (leadId: string) => `enrich.${leadId}`,
  send: (draftId: string) => `send.${draftId}`,
  classify: (messageId: string) => `classify.${messageId}`,
  followUp: (leadId: string, n: 1 | 2) => `draft.followup.${leadId}.${n}`,
  notify: (messageId: string) => `notify.${messageId}`,
  /**
   * A person's "draft a first touch" request. The minute stamp lets a later request through
   * (after a rejection, an invalid LLM answer or a fixed block) while a double click in the
   * same minute still dedupes; the draft worker refuses a second open first-touch draft.
   */
  firstDraft: (leadId: string, at: Date) => `draft.first.${leadId}.${minuteStamp(at)}`,
  /** A send re-enqueued by the send sweep: one per draft per sweep minute. */
  sendSweep: (draftId: string, at: Date) => `send.${draftId}.sweep${minuteStamp(at)}`,
  /** A send sweep the web app asked for after lifting a block. */
  sendSweepRun: (trigger: SendSweepTrigger, at: Date) => `send-sweep.${trigger}.${at.getTime()}`,
};
